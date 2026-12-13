import crypto from 'crypto';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createDatabase, createReadOnlyDatabase, seedFromCsv } from './server/db.ts';
import { todayInTaipei } from './src/lib/date.ts';

const db = createDatabase();
const roDb = createReadOnlyDatabase();
function loadOrCreateSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const secretPath = path.resolve(process.cwd(), 'data', '.session_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();
const STAFF_ACCESS_CODE = process.env.STAFF_ACCESS_CODE || 'STAFF-2026';
const SESSION_COOKIE = 'fh_session';

interface SessionPayload {
  role: 'adopter' | 'staff';
  adopter_id?: number;
  staff_name?: string;
  exp: number;
}

interface AuthedRequest extends Request {
  session?: SessionPayload | null;
}

function signSession(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySession(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return req.secure;
}

function getCookieOptions(req: Request) {
  const secure = isHttpsRequest(req);
  return {
    httpOnly: true,
    sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
    secure,
    path: '/',
  };
}

function attachSession(req: AuthedRequest, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
  const cookieToken = req.cookies?.[SESSION_COOKIE];
  req.session = verifySession(bearerToken) || verifySession(cookieToken);
  next();
}

function requireAdopter(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.session || req.session.role !== 'adopter' || !req.session.adopter_id) {
    res.status(401).json({ error: 'Adopter sign-in is required for this action.' });
    return;
  }
  next();
}

function requireStaff(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.session || req.session.role !== 'staff') {
    res.status(403).json({ error: 'Authorized shelter staff access is required.' });
    return;
  }
  next();
}

function setSessionCookie(req: Request, res: Response, payload: SessionPayload): string {
  const token = signSession(payload);
  res.cookie(SESSION_COOKIE, token, {
    ...getCookieOptions(req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

function clearSessionCookie(req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, getCookieOptions(req));
}

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const parsed = new Date(val);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachSession);

  // -------------------- AUTH ROUTES --------------------
  app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
    if (!req.session) {
      res.json({ role: 'guest' });
      return;
    }
    if (req.session.role === 'staff') {
      res.json({ role: 'staff', staffName: req.session.staff_name || 'Shelter Staff' });
      return;
    }
    const adopter = db
      .prepare('SELECT adopter_id, name, phone, email, address, housing_type, has_yard FROM adopter WHERE adopter_id = ?')
      .get(req.session.adopter_id) as Record<string, unknown> | undefined;

    if (!adopter) {
      clearSessionCookie(req, res);
      res.json({ role: 'guest' });
      return;
    }

    res.json({
      role: 'adopter',
      adopter: {
        ...adopter,
        has_yard: Boolean(adopter.has_yard),
      },
    });
  });

  app.post('/api/auth/login-adopter', (req: Request, res: Response) => {
    const { email, adopter_id } = req.body ?? {};
    let adopter: Record<string, unknown> | undefined;

    if (typeof adopter_id === 'number' || (typeof adopter_id === 'string' && adopter_id.trim() !== '')) {
      const parsedId = Number(adopter_id);
      if (!Number.isInteger(parsedId) || parsedId <= 0) {
        res.status(400).json({ error: 'Adopter ID must be a positive integer.' });
        return;
      }
      adopter = db
        .prepare('SELECT adopter_id, name, phone, email, address, housing_type, has_yard FROM adopter WHERE adopter_id = ?')
        .get(parsedId) as Record<string, unknown> | undefined;
    } else if (typeof email === 'string' && email.trim() !== '') {
      adopter = db
        .prepare('SELECT adopter_id, name, phone, email, address, housing_type, has_yard FROM adopter WHERE LOWER(email) = LOWER(?)')
        .get(email.trim()) as Record<string, unknown> | undefined;
    }

    if (!adopter) {
      res.status(404).json({ error: 'No adopter account matched that email or ID.' });
      return;
    }

    const token = setSessionCookie(req, res, {
      role: 'adopter',
      adopter_id: Number(adopter.adopter_id),
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });

    res.json({
      role: 'adopter',
      token,
      adopter: {
        ...adopter,
        has_yard: Boolean(adopter.has_yard),
      },
    });
  });

  app.post('/api/auth/register-adopter', (req: Request, res: Response) => {
    const { name, phone, email, address, housing_type, has_yard } = req.body ?? {};
    const cleanName = String(name ?? '').trim();
    const cleanPhone = String(phone ?? '').trim();
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanAddress = String(address ?? '').trim();
    const cleanHousing = String(housing_type ?? 'apartment').trim();

    if (!cleanName || !cleanPhone || !cleanEmail || !cleanAddress) {
      res.status(400).json({ error: 'Name, phone, email, and address are required.' });
      return;
    }
    if (!['house', 'apartment', 'other'].includes(cleanHousing)) {
      res.status(400).json({ error: 'Housing type must be house, apartment, or other.' });
      return;
    }

    const existing = db.prepare('SELECT adopter_id FROM adopter WHERE LOWER(email) = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An adopter account with this email already exists.' });
      return;
    }

    const result = db
      .prepare(
        'INSERT INTO adopter (name, phone, email, address, housing_type, has_yard) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(cleanName, cleanPhone, cleanEmail, cleanAddress, cleanHousing, has_yard ? 1 : 0);

    const adopterId = Number(result.lastInsertRowid);
    const created = db
      .prepare('SELECT adopter_id, name, phone, email, address, housing_type, has_yard FROM adopter WHERE adopter_id = ?')
      .get(adopterId) as Record<string, unknown>;

    const token = setSessionCookie(req, res, {
      role: 'adopter',
      adopter_id: adopterId,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });

    res.status(201).json({
      role: 'adopter',
      token,
      adopter: {
        ...created,
        has_yard: Boolean(created.has_yard),
      },
    });
  });

  app.post('/api/auth/login-staff', (req: Request, res: Response) => {
    const { staffCode, staffName } = req.body ?? {};
    if (String(staffCode ?? '').trim() !== STAFF_ACCESS_CODE) {
      res.status(401).json({ error: 'Invalid staff authorization code.' });
      return;
    }
    const cleanStaffName = String(staffName ?? '').trim() || 'Shelter Coordinator';
    const token = setSessionCookie(req, res, {
      role: 'staff',
      staff_name: cleanStaffName,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ role: 'staff', staffName: cleanStaffName, token });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    clearSessionCookie(req, res);
    res.json({ role: 'guest' });
  });

  // -------------------- PUBLIC SHELTER & ANIMAL ROUTES --------------------
  app.get('/api/shelters', (_req: Request, res: Response) => {
    const rows = db
      .prepare(
        `SELECT s.shelter_id, s.name, s.address, s.phone,
                COUNT(CASE WHEN a.status = 'available' THEN 1 END) AS available_count,
                COUNT(a.animal_id) AS total_count
         FROM shelter s
         LEFT JOIN animal a ON s.shelter_id = a.shelter_id
         GROUP BY s.shelter_id
         ORDER BY s.shelter_id ASC`
      )
      .all();
    res.json(rows);
  });

  app.get('/api/filters', (req: Request, res: Response) => {
    const species = String(req.query.species ?? '').trim();
    const shelters = db
      .prepare(
        `SELECT s.shelter_id, s.name,
                COUNT(CASE WHEN a.status = 'available' THEN 1 END) AS available_count
         FROM shelter s
         LEFT JOIN animal a ON s.shelter_id = a.shelter_id
         GROUP BY s.shelter_id
         ORDER BY s.shelter_id ASC`
      )
      .all();

    const speciesRows = db
      .prepare(
        `SELECT species, COUNT(*) AS count
         FROM animal
         WHERE status = 'available'
         GROUP BY species
         ORDER BY count DESC`
      )
      .all();

    const breedRows = species
      ? db
          .prepare(
            `SELECT breed, COUNT(*) AS count
             FROM animal
             WHERE status = 'available' AND species = ?
             GROUP BY breed
             ORDER BY count DESC`
          )
          .all(species)
      : db
          .prepare(
            `SELECT breed, COUNT(*) AS count
             FROM animal
             WHERE status = 'available'
             GROUP BY breed
             ORDER BY count DESC`
          )
          .all();

    res.json({ shelters, species: speciesRows, breeds: breedRows });
  });

  app.get('/api/animals', (req: AuthedRequest, res: Response) => {
    const isStaff = req.session?.role === 'staff';
    const requestedStatus = String(req.query.status ?? 'available').trim();
    const statusFilter = isStaff && ['available', 'adopted', 'all'].includes(requestedStatus)
      ? requestedStatus
      : 'available';

    const shelterId = String(req.query.shelter_id ?? '').trim();
    const species = String(req.query.species ?? '').trim();
    const breed = String(req.query.breed ?? '').trim();
    const sex = String(req.query.sex ?? '').trim();
    const q = String(req.query.q ?? '').trim();
    const sort = String(req.query.sort ?? 'newest_listing').trim();

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 24));
    const offset = (page - 1) * pageSize;

    const where: string[] = [];
    const params: unknown[] = [];

    if (statusFilter !== 'all') {
      where.push('a.status = ?');
      params.push(statusFilter);
    }
    if (shelterId) {
      where.push('a.shelter_id = ?');
      params.push(Number(shelterId));
    }
    if (species) {
      where.push('a.species = ?');
      params.push(species);
    }
    if (breed) {
      where.push('a.breed = ?');
      params.push(breed);
    }
    if (sex) {
      if (sex === 'UNKNOWN') {
        where.push('a.sex IS NULL');
      } else {
        where.push('a.sex = ?');
        params.push(sex);
      }
    }
    if (q) {
      where.push(
        '(CAST(a.animal_id AS TEXT) LIKE ? OR a.name LIKE ? OR a.breed LIKE ? OR s.name LIKE ?)'
      );
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    let orderSql = 'ORDER BY a.intake_date DESC, a.animal_id DESC';
    if (sort === 'longest_waiting') {
      orderSql = 'ORDER BY CASE WHEN a.intake_date IS NULL THEN 1 ELSE 0 END, a.intake_date ASC, a.animal_id ASC';
    } else if (sort === 'id_asc') {
      orderSql = 'ORDER BY a.animal_id ASC';
    }

    const totalRow = db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM animal a
         JOIN shelter s ON a.shelter_id = s.shelter_id
         ${whereSql}`
      )
      .get(...params) as { total: number };

    const reservedRow = db
      .prepare(
        `SELECT COUNT(*) AS reserved
         FROM animal a
         JOIN shelter s ON a.shelter_id = s.shelter_id
         ${whereSql ? `${whereSql} AND` : 'WHERE'} a.status = 'available'
           AND EXISTS (
             SELECT 1 FROM application ap
             WHERE ap.animal_id = a.animal_id AND ap.status = 'approved'
           )`
      )
      .get(...params) as { reserved: number };

    const rawItems = db
      .prepare(
        `SELECT a.animal_id, a.name, a.species, a.breed, a.sex, a.birth_date, a.intake_date, a.status,
                a.shelter_id, s.name AS shelter_name, s.address AS shelter_address, s.phone AS shelter_phone,
                CASE
                  WHEN a.intake_date IS NOT NULL
                  THEN CAST(julianday('now') - julianday(a.intake_date) AS INTEGER)
                  ELSE NULL
                END AS days_in_shelter,
                (SELECT COUNT(*) FROM medical_record m WHERE m.animal_id = a.animal_id) AS medical_count,
                CASE
                  WHEN a.status = 'available'
                   AND EXISTS (
                     SELECT 1 FROM application ap
                     WHERE ap.animal_id = a.animal_id AND ap.status = 'approved'
                   )
                  THEN 1 ELSE 0
                END AS is_reserved
         FROM animal a
         JOIN shelter s ON a.shelter_id = s.shelter_id
         ${whereSql}
         ${orderSql}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as Array<Record<string, unknown>>;

    const items = rawItems.map((item) => ({
      ...item,
      is_reserved: Boolean(item.is_reserved),
    }));

    res.json({
      items,
      total: totalRow.total,
      reservedCount: reservedRow.reserved,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalRow.total / pageSize)),
    });
  });

  app.get('/api/animals/:id', (req: AuthedRequest, res: Response) => {
    const animalId = Number(req.params.id);
    if (!Number.isInteger(animalId) || animalId <= 0) {
      res.status(400).json({ error: 'Invalid animal ID.' });
      return;
    }

    const animal = db
      .prepare(
        `SELECT a.animal_id, a.name, a.species, a.breed, a.sex, a.birth_date, a.intake_date, a.status,
                a.shelter_id, s.name AS shelter_name, s.address AS shelter_address, s.phone AS shelter_phone,
                CASE
                  WHEN a.intake_date IS NOT NULL
                  THEN CAST(julianday('now') - julianday(a.intake_date) AS INTEGER)
                  ELSE NULL
                END AS days_in_shelter
         FROM animal a
         JOIN shelter s ON a.shelter_id = s.shelter_id
         WHERE a.animal_id = ?`
      )
      .get(animalId) as Record<string, unknown> | undefined;

    if (!animal) {
      res.status(404).json({ error: 'Animal not found.' });
      return;
    }

    const isStaff = req.session?.role === 'staff';
    // Internal medical notes (diagnosis, treatment, cost) are restricted to authorized staff.
    // Adopters and public visitors see non-internal vaccination/checkup visit summary (record_no, record_type, visit_date).
    const medicalRecords = isStaff
      ? db
          .prepare(
            `SELECT animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost
             FROM medical_record
             WHERE animal_id = ?
             ORDER BY record_no ASC`
          )
          .all(animalId)
      : db
          .prepare(
            `SELECT animal_id, record_no, record_type, visit_date
             FROM medical_record
             WHERE animal_id = ?
             ORDER BY record_no ASC`
          )
          .all(animalId);

    let myApplications: unknown[] = [];
    if (req.session?.role === 'adopter' && req.session.adopter_id) {
      myApplications = db
        .prepare(
          `SELECT ap.application_id, ap.apply_date, ap.status, ado.adoption_date
           FROM application ap
           LEFT JOIN adoption ado ON ap.application_id = ado.application_id
           WHERE ap.animal_id = ? AND ap.adopter_id = ?
           ORDER BY ap.application_id DESC`
        )
        .all(animalId, req.session.adopter_id);
    }

    const hasApprovedRow = db
      .prepare(
        `SELECT 1 FROM application WHERE animal_id = ? AND status = 'approved' LIMIT 1`
      )
      .get(animalId);

    res.json({
      animal,
      medicalRecords,
      includesInternalMedicalNotes: isStaff,
      myApplications,
      hasApprovedApplication: Boolean(hasApprovedRow),
    });
  });

  // -------------------- ADOPTER WORKFLOW ROUTES --------------------
  app.post('/api/applications', requireAdopter, (req: AuthedRequest, res: Response) => {
    const animalId = Number(req.body?.animal_id);
    if (!Number.isInteger(animalId) || animalId <= 0) {
      res.status(400).json({ error: 'Valid animal_id is required.' });
      return;
    }

    const createAppTx = db.transaction(() => {
      const animal = db
        .prepare('SELECT animal_id, name, status FROM animal WHERE animal_id = ?')
        .get(animalId) as { animal_id: number; name: string; status: string } | undefined;

      if (!animal) {
        throw Object.assign(new Error('Animal not found.'), { statusCode: 404 });
      }
      if (animal.status !== 'available') {
        throw Object.assign(
          new Error('This animal has already been adopted and cannot receive new applications.'),
          { statusCode: 409 }
        );
      }

      const existingOpen = db
        .prepare(
          `SELECT application_id FROM application
           WHERE adopter_id = ? AND animal_id = ? AND status IN ('pending', 'approved')`
        )
        .get(req.session!.adopter_id, animalId);

      if (existingOpen) {
        throw Object.assign(
          new Error('You already have an active pending or approved application for this animal.'),
          { statusCode: 409 }
        );
      }

      const otherApproved = db
        .prepare(
          `SELECT application_id FROM application
           WHERE animal_id = ? AND status = 'approved' LIMIT 1`
        )
        .get(animalId);

      if (otherApproved) {
        throw Object.assign(
          new Error('This animal already has an approved application and is currently reserved.'),
          { statusCode: 409 }
        );
      }

      const applyDate = todayInTaipei();
      const insert = db
        .prepare(
          `INSERT INTO application (apply_date, status, adopter_id, animal_id)
           VALUES (?, 'pending', ?, ?)`
        )
        .run(applyDate, req.session!.adopter_id, animalId);

      return db
        .prepare(
          `SELECT ap.application_id, ap.apply_date, ap.status, ap.adopter_id, ap.animal_id,
                  an.name AS animal_name, an.species, an.breed
           FROM application ap
           JOIN animal an ON ap.animal_id = an.animal_id
           WHERE ap.application_id = ?`
        )
        .get(Number(insert.lastInsertRowid));
    });

    try {
      const created = createAppTx.immediate();
      res.status(201).json(created);
    } catch (err: unknown) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode || 400).json({ error: e.message || 'Could not submit application.' });
    }
  });

  app.get('/api/my-applications', requireAdopter, (req: AuthedRequest, res: Response) => {
    // Strictly scoped to req.session.adopter_id — adopters cannot view other adopters' records.
    const rows = db
      .prepare(
        `SELECT ap.application_id, ap.apply_date, ap.status, ap.animal_id,
                an.name AS animal_name, an.species, an.breed, an.sex, an.status AS animal_status,
                s.name AS shelter_name,
                ado.adoption_id, ado.adoption_date, ado.fee
         FROM application ap
         JOIN animal an ON ap.animal_id = an.animal_id
         JOIN shelter s ON an.shelter_id = s.shelter_id
         LEFT JOIN adoption ado ON ap.application_id = ado.application_id
         WHERE ap.adopter_id = ?
         ORDER BY ap.apply_date DESC, ap.application_id DESC`
      )
      .all(req.session!.adopter_id);

    res.json(rows);
  });

  // -------------------- STAFF WORKFLOW ROUTES --------------------
  app.get('/api/staff/applications', requireStaff, (req: AuthedRequest, res: Response) => {
    const status = String(req.query.status ?? 'pending').trim();
    if (!['pending', 'approved', 'rejected', 'all'].includes(status)) {
      res.status(400).json({ error: "Status filter must be 'pending', 'approved', 'rejected', or 'all'." });
      return;
    }
    const whereSql = status !== 'all' ? 'WHERE ap.status = ?' : '';
    const params = status !== 'all' ? [status] : [];

    // Oldest pending applications first (Query 4 / Part III requirement)
    const orderSql =
      status === 'pending'
        ? 'ORDER BY ap.apply_date ASC, ap.application_id ASC'
        : 'ORDER BY ap.apply_date DESC, ap.application_id DESC';

    const rows = db
      .prepare(
        `SELECT ap.application_id, ap.apply_date, ap.status,
                ad.adopter_id, ad.name AS adopter_name, ad.phone AS adopter_phone,
                ad.email AS adopter_email, ad.address AS adopter_address,
                ad.housing_type, ad.has_yard,
                an.animal_id, an.name AS animal_name, an.species, an.breed, an.sex,
                an.intake_date, an.status AS animal_status,
                s.shelter_id, s.name AS shelter_name,
                ado.adoption_id, ado.adoption_date, ado.fee,
                EXISTS (
                  SELECT 1 FROM application other
                  WHERE other.animal_id = ap.animal_id
                    AND other.application_id != ap.application_id
                    AND other.status = 'approved'
                ) AS has_other_approved_application
         FROM application ap
         JOIN adopter ad ON ap.adopter_id = ad.adopter_id
         JOIN animal an ON ap.animal_id = an.animal_id
         JOIN shelter s ON an.shelter_id = s.shelter_id
         LEFT JOIN adoption ado ON ap.application_id = ado.application_id
         ${whereSql}
         ${orderSql}`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json(
      rows.map((row) => ({
        ...row,
        has_yard: Boolean(row.has_yard),
        has_other_approved_application: Boolean(row.has_other_approved_application),
      }))
    );
  });

  app.patch('/api/staff/applications/:id/decision', requireStaff, (req: AuthedRequest, res: Response) => {
    const appId = Number(req.params.id);
    const decision = String(req.body?.decision ?? '').trim();

    if (!Number.isInteger(appId) || appId <= 0) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }
    if (!['approved', 'rejected', 'release'].includes(decision)) {
      res.status(400).json({ error: "Decision must be 'approved', 'rejected', or 'release'." });
      return;
    }

    const decisionTx = db.transaction(() => {
      const existing = db
        .prepare(
          `SELECT ap.application_id, ap.status, ap.animal_id,
                  (SELECT adoption_id FROM adoption WHERE application_id = ap.application_id) AS adoption_id
           FROM application ap
           WHERE ap.application_id = ?`
        )
        .get(appId) as { application_id: number; status: string; animal_id: number; adoption_id: number | null } | undefined;

      if (!existing) {
        throw Object.assign(new Error('Application not found.'), { statusCode: 404 });
      }
      if (existing.adoption_id) {
        throw Object.assign(
          new Error('Cannot change status of an application that already has a completed adoption.'),
          { statusCode: 409 }
        );
      }

      if (decision === 'release' && existing.status !== 'approved') {
        throw Object.assign(new Error('Only an approved application can release a reservation.'), { statusCode: 409 });
      }

      if (decision === 'approved') {
        const animal = db.prepare('SELECT status FROM animal WHERE animal_id = ?').get(existing.animal_id) as {
          status: string;
        };
        if (animal.status !== 'available') {
          throw Object.assign(new Error('Cannot approve: animal is already adopted.'), { statusCode: 409 });
        }

        const otherApproved = db
          .prepare(
            `SELECT application_id FROM application
             WHERE animal_id = ? AND application_id != ? AND status = 'approved' LIMIT 1`
          )
          .get(existing.animal_id, appId) as { application_id: number } | undefined;

        if (otherApproved) {
          throw Object.assign(
            new Error(
              `Cannot approve: animal already has another approved application (#${otherApproved.application_id}).`
            ),
            { statusCode: 409 }
          );
        }
      }

      const nextStatus = decision === 'release' ? 'rejected' : decision;
      db.prepare('UPDATE application SET status = ? WHERE application_id = ?').run(nextStatus, appId);

      return db
        .prepare('SELECT application_id, apply_date, status, adopter_id, animal_id FROM application WHERE application_id = ?')
        .get(appId);
    });

    try {
      const updated = decisionTx.immediate();
      res.json(updated);
    } catch (err: unknown) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode || 400).json({ error: e.message || 'Decision failed.' });
    }
  });

  app.post('/api/staff/adoptions/complete', requireStaff, (req: AuthedRequest, res: Response) => {
    const applicationId = Number(req.body?.application_id);
    const rawFee = req.body?.fee;
    const fee = rawFee === '' || rawFee === undefined || rawFee === null ? 0 : Number(rawFee);
    const today = todayInTaipei();
    const adoptionDate = String(req.body?.adoption_date ?? today).trim();

    if (!Number.isInteger(applicationId) || applicationId <= 0) {
      res.status(400).json({ error: 'Valid application_id is required.' });
      return;
    }
    if (!Number.isFinite(fee) || fee < 0) {
      res.status(400).json({ error: 'Adoption fee must be a non-negative number.' });
      return;
    }
    if (!isValidIsoDate(adoptionDate)) {
      res.status(400).json({ error: 'Adoption date must be a valid calendar date in YYYY-MM-DD format.' });
      return;
    }
    if (adoptionDate > today) {
      res.status(400).json({ error: 'Adoption date cannot be in the future.' });
      return;
    }

    // Atomic SQLite transaction: inserts adoption AND marks animal adopted together,
    // or rolls back both if any invariant fails.
    const completeAdoptionTx = db.transaction(() => {
      const appRow = db
        .prepare(
          `SELECT ap.application_id, ap.apply_date, ap.status AS app_status, ap.animal_id,
                  an.status AS animal_status, an.name AS animal_name
           FROM application ap
           JOIN animal an ON ap.animal_id = an.animal_id
           WHERE ap.application_id = ?`
        )
        .get(applicationId) as
        | {
            application_id: number;
            apply_date: string;
            app_status: string;
            animal_id: number;
            animal_status: string;
            animal_name: string;
          }
        | undefined;

      if (!appRow) {
        throw Object.assign(new Error('Application not found.'), { statusCode: 404 });
      }
      if (appRow.app_status !== 'approved') {
        throw Object.assign(
          new Error(`Only approved applications can be completed (current status: ${appRow.app_status}).`),
          { statusCode: 409 }
        );
      }
      if (appRow.animal_status !== 'available') {
        throw Object.assign(
          new Error(`Animal ${appRow.animal_name} is no longer available (status: ${appRow.animal_status}).`),
          { statusCode: 409 }
        );
      }
      if (adoptionDate < appRow.apply_date) {
        throw Object.assign(
          new Error(`Adoption date (${adoptionDate}) cannot be earlier than application date (${appRow.apply_date}).`),
          { statusCode: 400 }
        );
      }

      const existingAdoption = db
        .prepare('SELECT adoption_id FROM adoption WHERE application_id = ?')
        .get(applicationId);
      if (existingAdoption) {
        throw Object.assign(new Error('This application already has a recorded adoption.'), { statusCode: 409 });
      }

      const insertResult = db
        .prepare('INSERT INTO adoption (adoption_date, fee, application_id) VALUES (?, ?, ?)')
        .run(adoptionDate, Number(fee.toFixed(2)), applicationId);

      const updateAnimal = db
        .prepare("UPDATE animal SET status = 'adopted' WHERE animal_id = ? AND status = 'available'")
        .run(appRow.animal_id);

      if (updateAnimal.changes !== 1) {
        throw Object.assign(new Error('Failed to update animal status atomically; transaction rolled back.'), {
          statusCode: 409,
        });
      }

      return {
        adoption_id: Number(insertResult.lastInsertRowid),
        adoption_date: adoptionDate,
        fee: Number(fee.toFixed(2)),
        application_id: applicationId,
        animal_id: appRow.animal_id,
        animal_status: 'adopted',
      };
    });

    try {
      const outcome = completeAdoptionTx.immediate();
      res.status(201).json(outcome);
    } catch (err: unknown) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode || 400).json({ error: e.message || 'Adoption completion failed.' });
    }
  });

  app.post('/api/staff/medical-records', requireStaff, (req: AuthedRequest, res: Response) => {
    const animalId = Number(req.body?.animal_id);
    const recordType = String(req.body?.record_type ?? '').trim();
    const visitDate = String(req.body?.visit_date ?? '').trim();
    const diagnosis = String(req.body?.diagnosis ?? '').trim();
    const treatment = String(req.body?.treatment ?? '').trim();
    const cost = req.body?.cost === '' || req.body?.cost === undefined ? 0 : Number(req.body?.cost);

    if (!Number.isInteger(animalId) || animalId <= 0) {
      res.status(400).json({ error: 'Valid animal_id is required.' });
      return;
    }
    if (!recordType || !diagnosis || !treatment) {
      res.status(400).json({ error: 'Record type, diagnosis, and treatment are required.' });
      return;
    }
    if (!isValidIsoDate(visitDate)) {
      res.status(400).json({ error: 'Visit date must be in YYYY-MM-DD format.' });
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      res.status(400).json({ error: 'Cost must be a non-negative number.' });
      return;
    }

    const addMedicalTx = db.transaction(() => {
      const animal = db.prepare('SELECT animal_id, intake_date FROM animal WHERE animal_id = ?').get(animalId) as
        | { animal_id: number; intake_date: string | null }
        | undefined;
      if (!animal) {
        throw Object.assign(new Error('Animal not found.'), { statusCode: 404 });
      }
      if (animal.intake_date && visitDate < animal.intake_date) {
        throw Object.assign(
          new Error(`Visit date (${visitDate}) cannot precede animal listing date (${animal.intake_date}).`),
          { statusCode: 400 }
        );
      }

      const maxRow = db
        .prepare('SELECT COALESCE(MAX(record_no), 0) AS max_no FROM medical_record WHERE animal_id = ?')
        .get(animalId) as { max_no: number };
      const nextNo = maxRow.max_no + 1;

      db.prepare(
        `INSERT INTO medical_record (animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(animalId, nextNo, recordType, visitDate, diagnosis, treatment, Number(cost.toFixed(2)));

      return db
        .prepare('SELECT * FROM medical_record WHERE animal_id = ? AND record_no = ?')
        .get(animalId, nextNo);
    });

    try {
      const created = addMedicalTx();
      res.status(201).json(created);
    } catch (err: unknown) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode || 400).json({ error: e.message || 'Failed to add medical record.' });
    }
  });

  app.get('/api/staff/adopters', requireStaff, (_req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT ad.adopter_id, ad.name, ad.phone, ad.email, ad.address, ad.housing_type, ad.has_yard,
                COUNT(ap.application_id) AS application_count
         FROM adopter ad
         LEFT JOIN application ap ON ad.adopter_id = ap.adopter_id
         GROUP BY ad.adopter_id
         ORDER BY ad.adopter_id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        ...r,
        has_yard: Boolean(r.has_yard),
      }))
    );
  });

  app.get('/api/staff/stats', requireStaff, (_req: AuthedRequest, res: Response) => {
    const summary = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM shelter) AS shelter_count,
          (SELECT COUNT(*) FROM animal) AS animal_count,
          (SELECT COUNT(*) FROM animal WHERE status = 'available') AS available_count,
          (SELECT COUNT(*) FROM animal WHERE status = 'adopted') AS adopted_count,
          (SELECT COUNT(*) FROM adopter) AS adopter_count,
          (SELECT COUNT(*) FROM application) AS application_count,
          (SELECT COUNT(*) FROM application WHERE status = 'pending') AS pending_count,
          (SELECT COUNT(*) FROM application WHERE status = 'approved') AS approved_count,
          (SELECT COUNT(*) FROM application WHERE status = 'rejected') AS rejected_count,
          (SELECT COUNT(*) FROM adoption) AS adoption_count,
          (SELECT COUNT(*) FROM medical_record) AS medical_record_count`
      )
      .get();

    const longestWaiting = db
      .prepare(
        `SELECT a.animal_id, a.name, a.species, a.breed, a.intake_date, s.name AS shelter_name,
                CAST(julianday('now') - julianday(a.intake_date) AS INTEGER) AS days_in_shelter
         FROM animal a
         JOIN shelter s ON a.shelter_id = s.shelter_id
         WHERE a.status = 'available' AND a.intake_date IS NOT NULL
         ORDER BY days_in_shelter DESC
         LIMIT 5`
      )
      .all();

    const noApplicationsCount = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM animal a
         WHERE a.status = 'available'
           AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id)`
      )
      .get() as { count: number };

    res.json({
      summary,
      longestWaiting,
      noApplicationsCount: noApplicationsCount.count,
    });
  });

  app.post('/api/staff/reset-db', requireStaff, (_req: AuthedRequest, res: Response) => {
    const counts = seedFromCsv(db);
    res.json({ ok: true, counts });
  });

  // -------------------- DATABASE & SQL EXPLORER ROUTES --------------------
  app.get('/api/database/overview', (_req: AuthedRequest, res: Response) => {
    const counts = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM shelter) AS shelter,
          (SELECT COUNT(*) FROM animal) AS animal,
          (SELECT COUNT(*) FROM adopter) AS adopter,
          (SELECT COUNT(*) FROM application) AS application,
          (SELECT COUNT(*) FROM adoption) AS adoption,
          (SELECT COUNT(*) FROM medical_record) AS medical_record`
      )
      .get();

    const integrity = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM animal WHERE sex IS NULL) AS animal_null_sex,
          (SELECT COUNT(*) FROM animal WHERE birth_date IS NULL) AS animal_null_birth_date,
          (SELECT COUNT(*) FROM animal WHERE intake_date IS NULL) AS animal_null_intake_date,
          (SELECT COUNT(*) FROM animal WHERE status = 'adopted') AS animal_adopted_count,
          (SELECT COUNT(*) FROM animal WHERE status = 'available') AS animal_available_count,
          (SELECT COUNT(*) FROM adopter WHERE has_yard = 1) AS adopters_with_yard,
          (SELECT COUNT(*) FROM adopter WHERE has_yard = 0) AS adopters_without_yard`
      )
      .get();

    const fkCheck = db.prepare('PRAGMA foreign_key_check').all();

    res.json({
      counts,
      integrity,
      foreignKeyViolations: fkCheck.length,
    });
  });

  app.get('/api/database/queries/:queryId', (req: AuthedRequest, res: Response) => {
    const qid = req.params.queryId;
    const isStaff = req.session?.role === 'staff';

    if (qid === 'q1') {
      const rows = db
        .prepare('SELECT * FROM available_animals ORDER BY intake_date DESC, animal_id DESC LIMIT 25')
        .all();
      const total = (db.prepare('SELECT COUNT(*) AS c FROM available_animals').get() as { c: number }).c;
      res.json({
        id: 'q1',
        title: 'Query 1: Available Animals View (available_animals)',
        sql: `CREATE VIEW available_animals AS\nSELECT a.animal_id, a.name, a.species, a.breed, a.sex,\n       TIMESTAMPDIFF(YEAR, a.birth_date, CURDATE()) AS age_years,\n       s.name AS shelter_name\nFROM animal a\nJOIN shelter s ON a.shelter_id = s.shelter_id\nWHERE a.status = 'available';\n\nSELECT * FROM available_animals;`,
        totalCount: total,
        showingNote: `Showing 25 most recent rows out of ${total.toLocaleString()} available animals`,
        rows,
      });
      return;
    }

    if (qid === 'q2') {
      const rows = db
        .prepare(
          `SELECT animal_id, name, species, intake_date,
                  CAST(julianday('now') - julianday(intake_date) AS INTEGER) AS days_in_shelter
           FROM animal
           WHERE status = 'available' AND intake_date IS NOT NULL
           ORDER BY days_in_shelter DESC
           LIMIT 5`
        )
        .all();
      res.json({
        id: 'q2',
        title: 'Query 2: Five Available Animals Waiting Longest',
        sql: `SELECT animal_id, name, species, intake_date,\n       DATEDIFF(CURDATE(), intake_date) AS days_in_shelter\nFROM animal\nWHERE status = 'available'\nORDER BY days_in_shelter DESC\nLIMIT 5;`,
        totalCount: rows.length,
        rows,
      });
      return;
    }

    if (qid === 'q3') {
      const rows = db
        .prepare(
          `SELECT a.animal_id, a.name, a.species, a.breed, a.intake_date
           FROM animal a
           WHERE a.status = 'available'
             AND NOT EXISTS (
               SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id
             )
           ORDER BY a.intake_date ASC, a.animal_id ASC
           LIMIT 25`
        )
        .all();
      const total = (
        db
          .prepare(
            `SELECT COUNT(*) AS c FROM animal a
             WHERE a.status = 'available'
               AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id)`
          )
          .get() as { c: number }
      ).c;
      res.json({
        id: 'q3',
        title: 'Query 3: Available Animals With Zero Applications (NOT EXISTS)',
        sql: `SELECT a.animal_id, a.name, a.species\nFROM animal a\nWHERE a.status = 'available'\n  AND NOT EXISTS (\n    SELECT * FROM application ap\n    WHERE ap.animal_id = a.animal_id\n  );`,
        totalCount: total,
        showingNote: `Showing 25 longest-waiting rows out of ${total.toLocaleString()} animals with zero applications`,
        rows,
      });
      return;
    }

    if (qid === 'q4') {
      // Protect adopter PII if caller is not authorized staff
      const rows = isStaff
        ? db
            .prepare(
              `SELECT ap.application_id, ap.apply_date,
                      ad.name AS adopter_name, ad.phone,
                      an.name AS animal_name
               FROM application ap
               JOIN adopter ad ON ap.adopter_id = ad.adopter_id
               JOIN animal an ON ap.animal_id = an.animal_id
               WHERE ap.status = 'pending'
               ORDER BY ap.apply_date ASC, ap.application_id ASC`
            )
            .all()
        : db
            .prepare(
              `SELECT ap.application_id, ap.apply_date,
                      'Restricted (Staff Only)' AS adopter_name,
                      'Restricted (Staff Only)' AS phone,
                      an.name AS animal_name
               FROM application ap
               JOIN animal an ON ap.animal_id = an.animal_id
               WHERE ap.status = 'pending'
               ORDER BY ap.apply_date ASC, ap.application_id ASC`
            )
            .all();

      res.json({
        id: 'q4',
        title: 'Query 4: Pending Applications Worklist (Oldest First)',
        sql: `SELECT ap.application_id, ap.apply_date,\n       ad.name AS adopter_name, ad.phone,\n       an.name AS animal_name\nFROM application ap\nJOIN adopter ad ON ap.adopter_id = ad.adopter_id\nJOIN animal an ON ap.animal_id = an.animal_id\nWHERE ap.status = 'pending'\nORDER BY ap.apply_date;`,
        totalCount: rows.length,
        restrictedNotice: isStaff
          ? null
          : 'Adopter contact details are masked for non-staff sessions. Sign in as Staff to view contact fields.',
        rows,
      });
      return;
    }

    if (qid === 'q5') {
      let targetAdopterId: number | null = null;
      if (isStaff) {
        targetAdopterId = Number(req.query.adopter_id) || 1;
      } else if (req.session?.role === 'adopter' && req.session.adopter_id) {
        targetAdopterId = req.session.adopter_id;
      }

      if (!targetAdopterId) {
        res.json({
          id: 'q5',
          title: "Query 5: Adopter's Application History (LEFT JOIN adoption)",
          sql: `SELECT ap.application_id, an.name AS animal_name,\n       ap.apply_date, ap.status, ado.adoption_date\nFROM application ap\nJOIN animal an ON ap.animal_id = an.animal_id\nLEFT JOIN adoption ado ON ap.application_id = ado.application_id\nWHERE ap.adopter_id = ?\nORDER BY ap.apply_date DESC;`,
          totalCount: 0,
          restrictedNotice: 'Sign in as an Adopter (to view your own history) or Staff (to inspect any adopter).',
          rows: [],
        });
        return;
      }

      const rows = db
        .prepare(
          `SELECT ap.application_id, an.name AS animal_name,
                  ap.apply_date, ap.status, ado.adoption_date
           FROM application ap
           JOIN animal an ON ap.animal_id = an.animal_id
           LEFT JOIN adoption ado ON ap.application_id = ado.application_id
           WHERE ap.adopter_id = ?
           ORDER BY ap.apply_date DESC, ap.application_id DESC`
        )
        .all(targetAdopterId);

      res.json({
        id: 'q5',
        title: `Query 5: Adopter #${targetAdopterId} Application History (LEFT JOIN adoption)`,
        sql: `SELECT ap.application_id, an.name AS animal_name,\n       ap.apply_date, ap.status, ado.adoption_date\nFROM application ap\nJOIN animal an ON ap.animal_id = an.animal_id\nLEFT JOIN adoption ado ON ap.application_id = ado.application_id\nWHERE ap.adopter_id = ${targetAdopterId}\nORDER BY ap.apply_date DESC;`,
        totalCount: rows.length,
        adopterId: targetAdopterId,
        rows,
      });
      return;
    }

    res.status(404).json({ error: 'Unknown query ID.' });
  });

  app.post('/api/database/custom-query', (req: AuthedRequest, res: Response) => {
    let rawSql = typeof req.body?.sql === 'string' ? req.body.sql : '';
    if (!rawSql && typeof req.body?.sqlBase64 === 'string') {
      try {
        rawSql = Buffer.from(req.body.sqlBase64, 'base64').toString('utf-8');
      } catch {
        res.status(400).json({ error: 'Invalid encoded SQL payload.' });
        return;
      }
    }
    let workingSql = rawSql.trim();
    if (!workingSql) {
      res.status(400).json({ error: 'Please enter a SQL SELECT query.' });
      return;
    }
    if (workingSql.length > 4000) {
      res.status(400).json({ error: 'Query exceeds maximum length of 4,000 characters.' });
      return;
    }

    let note: string | null = null;
    // Allow pasting Query 1 verbatim from the proposal (CREATE VIEW available_animals AS ...; SELECT ...;)
    const createViewMatch = workingSql.match(
      /^CREATE\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?available_animals\s+AS\s+[\s\S]*?;\s*([\s\S]+)$/i
    );
    if (createViewMatch) {
      workingSql = createViewMatch[1].trim();
      note = 'View "available_animals" is already pre-created in the database; executed the SELECT statement.';
    }

    // Translate MySQL date functions from the assignment proposal into SQLite equivalents
    workingSql = workingSql
      .replace(
        /\bTIMESTAMPDIFF\s*\(\s*YEAR\s*,\s*([^,]+?)\s*,\s*CURDATE\s*\(\s*\)\s*\)/gi,
        "CAST((julianday('now') - julianday($1)) / 365.25 AS INTEGER)"
      )
      .replace(
        /\bDATEDIFF\s*\(\s*CURDATE\s*\(\s*\)\s*,\s*([^)]+?)\s*\)/gi,
        "CAST(julianday('now') - julianday($1) AS INTEGER)"
      )
      .replace(
        /\bTIMESTAMPDIFF\s*\(\s*YEAR\s*,\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)/gi,
        'CAST((julianday($2) - julianday($1)) / 365.25 AS INTEGER)'
      )
      .replace(
        /\bDATEDIFF\s*\(\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)/gi,
        'CAST(julianday($1) - julianday($2) AS INTEGER)'
      )
      .replace(/\bCURDATE\s*\(\s*\)/gi, "date('now')");

    // Strip a single optional trailing semicolon
    const withoutTrailingSemi = workingSql.replace(/;\s*$/, '');
    // Strip comments and string literals only for structural validation
    const strippedForValidation = withoutTrailingSemi
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/'(?:''|[^'])*'/g, "''")
      .trim();

    if (strippedForValidation.includes(';')) {
      res.status(400).json({ error: 'Only a single SELECT statement is allowed at a time.' });
      return;
    }

    if (!/^(SELECT|WITH)\b/i.test(strippedForValidation)) {
      res.status(400).json({
        error: 'Only read-only SELECT (or WITH ... SELECT) queries are permitted.',
      });
      return;
    }

    if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|LOAD_EXTENSION)\b/i.test(strippedForValidation)) {
      res.status(400).json({
        error: 'Data-modifying or administrative SQL keywords are not permitted.',
      });
      return;
    }

    const isStaff = req.session?.role === 'staff';
    if (!isStaff) {
      const touchesRestricted = /\b(adopter|application|adoption|medical_record|sqlite_master|sqlite_schema|sqlite_temp_master)\b/i.test(
        strippedForValidation
      );
      if (touchesRestricted) {
        res.status(403).json({
          error:
            'Queries referencing adopter, application, adoption, or medical_record require Staff sign-in. Public sessions can query animal, shelter, and available_animals.',
        });
        return;
      }
    }

    const MAX_ROWS = 200;
    const start = performance.now();
    try {
      const stmt = roDb.prepare(withoutTrailingSemi);
      if (!stmt.reader) {
        res.status(400).json({ error: 'Query must return rows (SELECT statement).' });
        return;
      }

      const rows: Array<Record<string, unknown>> = [];
      let truncated = false;
      for (const row of stmt.iterate()) {
        if (rows.length >= MAX_ROWS) {
          truncated = true;
          break;
        }
        rows.push(row as Record<string, unknown>);
      }
      const columns = stmt.columns().map((c) => c.name);
      const durationMs = Number((performance.now() - start).toFixed(2));

      res.json({
        columns,
        rows,
        rowCount: rows.length,
        truncated,
        maxRows: MAX_ROWS,
        durationMs,
        note,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'SQL execution failed.';
      res.status(400).json({ error: message });
    }
  });

  // -------------------- VITE / STATIC SERVING --------------------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`FurEver Home server listening on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FurEver Home server:', err);
  process.exit(1);
});
