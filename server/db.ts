import Database from 'better-sqlite3';
import { parse } from 'csv-parse/sync';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'furever_home.db');

const CSV_PATHS = {
  shelter: path.resolve(process.cwd(), 'seed/shelter_c945c294.csv'),
  adopter: path.resolve(process.cwd(), 'seed/adopter_cb8af4be.csv'),
  animal: path.resolve(process.cwd(), 'seed/animal_d5cefa65.csv'),
  application: path.resolve(process.cwd(), 'seed/application_8ce9c110.csv'),
  adoption: path.resolve(process.cwd(), 'seed/adoption_75e8dc08.csv'),
  medical_record: path.resolve(process.cwd(), 'seed/medical_record_429c71b3.csv'),
};

function nullIfBlank(val: string | undefined | null): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed;
}

function readCsv(filePath: string): Record<string, string>[] {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return parse(raw, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    trim: true,
  }) as Record<string, string>[];
}

export function createDatabase(): Database.Database {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  initSchema(db);
  seedIfEmpty(db);
  return db;
}

export function createReadOnlyDatabase(): Database.Database {
  const roDb = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  roDb.pragma('query_only = ON');
  return roDb;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shelter (
      shelter_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS animal (
      animal_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      species TEXT NOT NULL,
      breed TEXT NOT NULL,
      sex TEXT CHECK (sex IN ('M', 'F') OR sex IS NULL),
      birth_date TEXT,
      intake_date TEXT,
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'adopted')),
      shelter_id INTEGER NOT NULL,
      FOREIGN KEY (shelter_id) REFERENCES shelter(shelter_id) ON UPDATE CASCADE ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS adopter (
      adopter_id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL,
      housing_type TEXT NOT NULL CHECK (housing_type IN ('house', 'apartment', 'other')),
      has_yard INTEGER NOT NULL DEFAULT 0 CHECK (has_yard IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS application (
      application_id INTEGER PRIMARY KEY AUTOINCREMENT,
      apply_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      adopter_id INTEGER NOT NULL,
      animal_id INTEGER NOT NULL,
      FOREIGN KEY (adopter_id) REFERENCES adopter(adopter_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      FOREIGN KEY (animal_id) REFERENCES animal(animal_id) ON UPDATE CASCADE ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS adoption (
      adoption_id INTEGER PRIMARY KEY AUTOINCREMENT,
      adoption_date TEXT NOT NULL,
      fee REAL NOT NULL DEFAULT 0.00 CHECK (fee >= 0),
      application_id INTEGER NOT NULL UNIQUE,
      FOREIGN KEY (application_id) REFERENCES application(application_id) ON UPDATE CASCADE ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS medical_record (
      animal_id INTEGER NOT NULL,
      record_no INTEGER NOT NULL,
      record_type TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      diagnosis TEXT NOT NULL,
      treatment TEXT NOT NULL,
      cost REAL NOT NULL DEFAULT 0.00 CHECK (cost >= 0),
      PRIMARY KEY (animal_id, record_no),
      FOREIGN KEY (animal_id) REFERENCES animal(animal_id) ON UPDATE CASCADE ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_animal_status_shelter ON animal(status, shelter_id);
    CREATE INDEX IF NOT EXISTS idx_animal_species_breed ON animal(species, breed);
    CREATE INDEX IF NOT EXISTS idx_application_status_date ON application(status, apply_date);
    CREATE INDEX IF NOT EXISTS idx_application_adopter ON application(adopter_id);
    CREATE INDEX IF NOT EXISTS idx_application_animal ON application(animal_id);

    CREATE VIEW IF NOT EXISTS available_animals AS
    SELECT
      a.animal_id,
      a.name,
      a.species,
      a.breed,
      a.sex,
      a.birth_date,
      a.intake_date,
      CASE
        WHEN a.birth_date IS NOT NULL
        THEN CAST((julianday('now') - julianday(a.birth_date)) / 365.25 AS INTEGER)
        ELSE NULL
      END AS age_years,
      s.shelter_id,
      s.name AS shelter_name
    FROM animal a
    JOIN shelter s ON a.shelter_id = s.shelter_id
    WHERE a.status = 'available';
  `);
}

export function seedFromCsv(db: Database.Database): Record<string, number> {
  const shelters = readCsv(CSV_PATHS.shelter);
  const adopters = readCsv(CSV_PATHS.adopter);
  const animals = readCsv(CSV_PATHS.animal);
  const applications = readCsv(CSV_PATHS.application);
  const adoptions = readCsv(CSV_PATHS.adoption);
  const medicalRecords = readCsv(CSV_PATHS.medical_record);

  const runSeed = db.transaction(() => {
    db.exec(`
      DELETE FROM medical_record;
      DELETE FROM adoption;
      DELETE FROM application;
      DELETE FROM animal;
      DELETE FROM adopter;
      DELETE FROM shelter;
      DELETE FROM sqlite_sequence WHERE name IN ('adopter', 'application', 'adoption');
    `);

    const insertShelter = db.prepare(
      'INSERT INTO shelter (shelter_id, name, address, phone) VALUES (?, ?, ?, ?)'
    );
    for (const row of shelters) {
      insertShelter.run(
        Number(row.shelter_id),
        row.name,
        row.address || '',
        row.phone || ''
      );
    }

    const insertAdopter = db.prepare(
      'INSERT INTO adopter (adopter_id, name, phone, email, address, housing_type, has_yard) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const row of adopters) {
      const yardVal = row.has_yard === '1' || row.has_yard?.toLowerCase() === 'true' ? 1 : 0;
      insertAdopter.run(
        Number(row.adopter_id),
        row.name,
        row.phone,
        row.email,
        row.address,
        row.housing_type,
        yardVal
      );
    }

    const insertAnimal = db.prepare(
      'INSERT INTO animal (animal_id, name, species, breed, sex, birth_date, intake_date, status, shelter_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const row of animals) {
      insertAnimal.run(
        Number(row.animal_id),
        row.name,
        row.species,
        row.breed,
        nullIfBlank(row.sex),
        nullIfBlank(row.birth_date),
        nullIfBlank(row.intake_date),
        row.status,
        Number(row.shelter_id)
      );
    }

    const insertApplication = db.prepare(
      'INSERT INTO application (application_id, apply_date, status, adopter_id, animal_id) VALUES (?, ?, ?, ?, ?)'
    );
    for (const row of applications) {
      insertApplication.run(
        Number(row.application_id),
        row.apply_date,
        row.status,
        Number(row.adopter_id),
        Number(row.animal_id)
      );
    }

    const insertAdoption = db.prepare(
      'INSERT INTO adoption (adoption_id, adoption_date, fee, application_id) VALUES (?, ?, ?, ?)'
    );
    for (const row of adoptions) {
      insertAdoption.run(
        Number(row.adoption_id),
        row.adoption_date,
        Number(row.fee),
        Number(row.application_id)
      );
    }

    const insertMedical = db.prepare(
      'INSERT INTO medical_record (animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const row of medicalRecords) {
      insertMedical.run(
        Number(row.animal_id),
        Number(row.record_no),
        row.record_type,
        row.visit_date,
        row.diagnosis,
        row.treatment,
        Number(row.cost)
      );
    }
  });

  runSeed();

  return {
    shelter: shelters.length,
    animal: animals.length,
    adopter: adopters.length,
    application: applications.length,
    adoption: adoptions.length,
    medical_record: medicalRecords.length,
  };
}

function seedIfEmpty(db: Database.Database): void {
  const row = db.prepare('SELECT COUNT(*) AS count FROM shelter').get() as { count: number };
  if (row.count === 0) {
    const counts = seedFromCsv(db);
    console.log('Seeded FurEver Home SQLite database from CSVs:', counts);
  }
}
