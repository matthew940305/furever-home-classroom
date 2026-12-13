"""
FurEver Home — Python / Flask / Jinja2 / Bootstrap 5 / MySQL 8.0+ Application
Implements Final Proposal Part III specifications and all business rules.
"""
from __future__ import annotations

import datetime as dt
import base64
import binascii
import math
import os
import re
import secrets
from decimal import Decimal
from functools import wraps
from pathlib import Path
from time import perf_counter

import pymysql
from dotenv import load_dotenv
from flask import (
    Flask,
    flash,
    jsonify,
    redirect,
    render_template,
    request,
    send_from_directory,
    session,
    url_for,
)
from flask.json.provider import DefaultJSONProvider
from werkzeug.datastructures import MultiDict

load_dotenv()

app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY") or secrets.token_hex(32)
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = os.getenv("FUREVER_HTTPS") == "1"

STAFF_ACCESS_CODE = os.getenv("STAFF_ACCESS_CODE", "STAFF-2026")
UI_DIST = Path(os.getenv("FUREVER_UI_DIST") or Path(__file__).resolve().parent.parent / "dist")


class ClassroomJSONProvider(DefaultJSONProvider):
    @staticmethod
    def default(value):
        if isinstance(value, dt.date):
            return value.isoformat()
        if isinstance(value, Decimal):
            return float(value)
        return DefaultJSONProvider.default(value)


app.json = ClassroomJSONProvider(app)
app.json.sort_keys = False


def wants_api() -> bool:
    return request.path.startswith("/api/")


def submitted_form() -> MultiDict:
    if not request.is_json:
        return request.form
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return MultiDict()
    keys = {"staffCode": "staff_code", "staffName": "staff_name"}
    return MultiDict(
        (keys.get(key, key), "on" if value is True else "off" if value is False else str(value))
        for key, value in payload.items()
        if isinstance(value, (str, int, float, bool))
    )


def action_result(message, category, destination, data=None, status=None):
    if wants_api():
        if category in ("danger", "warning"):
            return jsonify(error=message), status or 400
        return jsonify(data or {"message": message}), status or 200
    flash(message, category)
    return redirect(destination)


def get_db(readonly: bool = False) -> pymysql.Connection:
    conn = pymysql.connect(
        host=os.getenv("MYSQL_HOST", "127.0.0.1"),
        port=int(os.getenv("MYSQL_PORT", "3306")),
        user=os.getenv("MYSQL_USER", "root"),
        password=os.getenv("MYSQL_PASSWORD", ""),
        database=os.getenv("MYSQL_DATABASE", "furever_home"),
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
        init_command="SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED",
    )
    if readonly:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
    return conn


def current_auth() -> dict:
    role = session.get("role", "guest")
    if role == "staff":
        return {"role": "staff", "staff_name": session.get("staff_name", "Shelter Coordinator")}
    if role == "adopter" and session.get("adopter_id"):
        return {
            "role": "adopter",
            "adopter_id": session.get("adopter_id"),
            "adopter_name": session.get("adopter_name"),
            "adopter_email": session.get("adopter_email"),
        }
    return {"role": "guest"}


@app.get("/api/auth/me")
def auth_profile():
    auth = current_auth()
    if auth["role"] == "staff":
        return {"role": "staff", "staffName": auth["staff_name"]}
    if auth["role"] == "adopter":
        conn = get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    """SELECT adopter_id, name, phone, email, address, housing_type, has_yard
                       FROM adopter WHERE adopter_id = %s""",
                    (auth["adopter_id"],),
                )
                adopter = cur.fetchone()
            if adopter:
                adopter["has_yard"] = bool(adopter["has_yard"])
                return {"role": "adopter", "adopter": adopter}
            session.clear()
        finally:
            conn.close()
    return {"role": "guest"}


@app.context_processor
def inject_auth():
    return {"auth": current_auth()}


def is_valid_iso_date(value: str) -> bool:
    try:
        return dt.date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def today_in_taipei() -> str:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat()


def lock_application_and_animal(cur, app_id: int):
    cur.execute("SELECT animal_id FROM application WHERE application_id = %s", (app_id,))
    reference = cur.fetchone()
    if not reference:
        return None, None
    cur.execute(
        "SELECT status, name FROM animal WHERE animal_id = %s FOR UPDATE",
        (reference["animal_id"],),
    )
    animal = cur.fetchone()
    cur.execute(
        "SELECT application_id, apply_date, status, animal_id FROM application "
        "WHERE application_id = %s FOR UPDATE",
        (app_id,),
    )
    return cur.fetchone(), animal


def require_adopter(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if session.get("role") != "adopter" or not session.get("adopter_id"):
            if wants_api():
                return jsonify(error="Adopter sign-in is required for this action."), 401
            flash("Please sign in as an adopter to continue.", "warning")
            return redirect(url_for("auth_page", tab="adopter", next=request.full_path))
        return fn(*args, **kwargs)

    return wrapper


def require_staff(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if session.get("role") != "staff":
            if wants_api():
                return jsonify(error="Authorized shelter staff access is required."), 403
            flash("Authorized shelter staff access is required.", "warning")
            return redirect(url_for("auth_page", tab="staff", next=request.full_path))
        return fn(*args, **kwargs)

    return wrapper


# -------------------- AUTH ROUTES --------------------
@app.route("/auth")
def auth_page():
    tab = request.args.get("tab", "adopter")
    if tab not in ("adopter", "register", "staff"):
        tab = "adopter"
    return render_template("auth.html", active_tab=tab, next_url=request.args.get("next", ""))


@app.post("/api/auth/login-adopter")
@app.post("/auth/login-adopter")
def login_adopter():
    form = submitted_form()
    email = (form.get("email") or "").strip()
    adopter_id_raw = (form.get("adopter_id") or "").strip()
    next_url = form.get("next") or url_for("browse")

    conn = get_db()
    try:
        with conn.cursor() as cur:
            if adopter_id_raw:
                if not adopter_id_raw.isdigit():
                    return action_result("Adopter ID must be a positive integer.", "danger", url_for("auth_page", tab="adopter"))
                cur.execute(
                    "SELECT adopter_id, name, email FROM adopter WHERE adopter_id = %s",
                    (int(adopter_id_raw),),
                )
            else:
                cur.execute(
                    "SELECT adopter_id, name, email FROM adopter WHERE LOWER(email) = LOWER(%s)",
                    (email,),
                )
            adopter = cur.fetchone()
    finally:
        conn.close()

    if not adopter:
        return action_result("No adopter account matched that email or ID.", "danger", url_for("auth_page", tab="adopter"), status=401)

    session.clear()
    session["role"] = "adopter"
    session["adopter_id"] = adopter["adopter_id"]
    session["adopter_name"] = adopter["name"]
    session["adopter_email"] = adopter["email"]
    if wants_api():
        return auth_profile()
    return action_result(f"Signed in as {adopter['name']}.", "success",
                         next_url if next_url.startswith("/") and not next_url.startswith("//") else url_for("browse"))


@app.post("/api/auth/register-adopter")
@app.post("/auth/register-adopter")
def register_adopter():
    form = submitted_form()
    name = (form.get("name") or "").strip()
    phone = (form.get("phone") or "").strip()
    email = (form.get("email") or "").strip().lower()
    address = (form.get("address") or "").strip()
    housing_type = (form.get("housing_type") or "apartment").strip()
    has_yard = form.get("has_yard") == "on"

    if not all([name, phone, email, address]) or housing_type not in ("house", "apartment", "other"):
        return action_result("All fields are required and housing type must be valid.", "danger", url_for("auth_page", tab="register"))

    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT adopter_id FROM adopter WHERE LOWER(email) = %s", (email,))
            if cur.fetchone():
                return action_result("An adopter account with this email already exists.", "danger", url_for("auth_page", tab="register"), status=409)
            cur.execute(
                """INSERT INTO adopter (name, phone, email, address, housing_type, has_yard)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                (name, phone, email, address, housing_type, has_yard),
            )
            adopter_id = cur.lastrowid
        conn.commit()
    finally:
        conn.close()

    session.clear()
    session["role"] = "adopter"
    session["adopter_id"] = adopter_id
    session["adopter_name"] = name
    session["adopter_email"] = email
    if wants_api():
        return auth_profile(), 201
    return action_result("Adopter account created and signed in.", "success", url_for("browse"))


@app.post("/api/auth/login-staff")
@app.post("/auth/login-staff")
def login_staff():
    form = submitted_form()
    staff_code = (form.get("staff_code") or "").strip()
    staff_name = (form.get("staff_name") or "").strip() or "Shelter Coordinator"
    next_url = form.get("next") or url_for("staff_console")

    if not secrets.compare_digest(staff_code, STAFF_ACCESS_CODE):
        return action_result("Invalid staff authorization code.", "danger", url_for("auth_page", tab="staff"), status=401)

    session.clear()
    session["role"] = "staff"
    session["staff_name"] = staff_name
    if wants_api():
        return auth_profile()
    return action_result(f"Signed in as staff: {staff_name}.", "success",
                         next_url if next_url.startswith("/") and not next_url.startswith("//") else url_for("staff_console"))


@app.post("/api/auth/logout")
@app.post("/auth/logout")
def logout():
    session.clear()
    return action_result("Signed out.", "info", url_for("browse"))


# -------------------- ADOPTER / PUBLIC ROUTES --------------------
@app.get("/")
def home():
    if os.getenv("FUREVER_ORIGINAL_UI") == "1":
        return send_from_directory(UI_DIST, "index.html", max_age=0)
    return browse()


@app.get("/assets/<path:name>")
def frontend_asset(name):
    return send_from_directory(UI_DIST / "assets", name)


@app.get("/api/animals")
@app.get("/classic")
def browse():
    species = (request.args.get("species") or "").strip()
    shelter_id = (request.args.get("shelter_id") or "").strip()
    breed = (request.args.get("breed") or "").strip()
    sex = (request.args.get("sex") or "").strip()
    q = (request.args.get("q") or "").strip()
    sort = (request.args.get("sort") or "newest_listing").strip()
    page = max(1, request.args.get("page", 1, type=int))
    page_size = min(100, max(1, request.args.get("pageSize", 24, type=int))) if wants_api() else 24
    offset = (page - 1) * page_size

    status = request.args.get("status", "available")
    if session.get("role") != "staff" or status not in ("all", "adopted", "available"):
        status = "available"
    where = [] if status == "all" else ["a.status = %s"]
    params: list = []
    if where:
        params.append(status)

    if shelter_id.isdigit():
        where.append("a.shelter_id = %s")
        params.append(int(shelter_id))
    if species:
        where.append("a.species = %s")
        params.append(species)
    if breed:
        where.append("a.breed = %s")
        params.append(breed)
    if sex == "UNKNOWN":
        where.append("a.sex IS NULL")
    elif sex in ("M", "F"):
        where.append("a.sex = %s")
        params.append(sex)
    if q:
        where.append(
            "(CAST(a.animal_id AS CHAR) LIKE %s OR a.name LIKE %s OR a.breed LIKE %s OR s.name LIKE %s)"
        )
        like = f"%{q}%"
        params.extend([like, like, like, like])

    where_sql = "WHERE " + " AND ".join(where) if where else ""
    reserved_where = f"{where_sql} AND" if where else "WHERE"
    order_sql = "ORDER BY a.intake_date DESC, a.animal_id DESC"
    if sort == "longest_waiting":
        order_sql = "ORDER BY (a.intake_date IS NULL) ASC, a.intake_date ASC, a.animal_id ASC"
    elif sort == "id_asc":
        order_sql = "ORDER BY a.animal_id ASC"

    conn = get_db()
    try:
        with conn.cursor() as cur:
            if not wants_api():
                shelters, _, breeds = load_filters(cur, species)
            cur.execute(
                f"SELECT COUNT(*) AS total FROM animal a JOIN shelter s ON a.shelter_id = s.shelter_id {where_sql}",
                params,
            )
            total = cur.fetchone()["total"]

            cur.execute(
                f"""SELECT COUNT(*) AS reserved
                    FROM animal a
                    JOIN shelter s ON a.shelter_id = s.shelter_id
                    {reserved_where} a.status = 'available'
                      AND EXISTS (
                        SELECT 1 FROM application ap
                        WHERE ap.animal_id = a.animal_id AND ap.status = 'approved'
                      )""",
                params,
            )
            reserved_count = cur.fetchone()["reserved"]

            cur.execute(
                f"""SELECT a.animal_id, a.name, a.species, a.breed, a.sex,
                           a.birth_date, a.intake_date, a.status, a.shelter_id, s.name AS shelter_name,
                           s.address AS shelter_address, s.phone AS shelter_phone,
                           DATEDIFF(CURDATE(), a.intake_date) AS days_in_shelter,
                           (SELECT COUNT(*) FROM medical_record m WHERE m.animal_id = a.animal_id) AS medical_count,
                           a.status = 'available' AND EXISTS (
                             SELECT 1 FROM application ap
                             WHERE ap.animal_id = a.animal_id AND ap.status = 'approved'
                           ) AS is_reserved
                    FROM animal a
                    JOIN shelter s ON a.shelter_id = s.shelter_id
                    {where_sql}
                    {order_sql}
                    LIMIT %s OFFSET %s""",
                [*params, page_size, offset],
            )
            animals = cur.fetchall()
    finally:
        conn.close()

    total_pages = max(1, math.ceil(total / page_size))
    if wants_api():
        for animal in animals:
            animal["is_reserved"] = bool(animal["is_reserved"])
        return dict(items=animals, total=total, reservedCount=reserved_count, page=page,
                    pageSize=page_size, totalPages=total_pages)
    return render_template(
        "browse.html",
        animals=animals,
        shelters=shelters,
        breeds=breeds,
        total=total,
        reserved_count=reserved_count,
        open_available_count=max(0, total - reserved_count),
        page=page,
        total_pages=total_pages,
        filters={
            "species": species,
            "shelter_id": shelter_id,
            "breed": breed,
            "sex": sex,
            "q": q,
            "sort": sort,
        },
    )


def load_filters(cur, species):
    cur.execute(
        """SELECT s.shelter_id, s.name,
                  COUNT(CASE WHEN a.status = 'available' THEN 1 END) AS available_count
           FROM shelter s LEFT JOIN animal a ON s.shelter_id = a.shelter_id
           GROUP BY s.shelter_id, s.name ORDER BY s.shelter_id"""
    )
    shelters = cur.fetchall()
    cur.execute("SELECT species, COUNT(*) AS count FROM animal WHERE status = 'available' GROUP BY species ORDER BY count DESC")
    species_counts = cur.fetchall()
    species_clause = "AND species = %s" if species else ""
    cur.execute(
        f"""SELECT breed, COUNT(*) AS count FROM animal WHERE status = 'available' {species_clause}
            GROUP BY breed ORDER BY count DESC, breed""",
        (species,) if species else (),
    )
    return shelters, species_counts, cur.fetchall()


@app.get("/api/filters")
def api_filters():
    conn = get_db()
    try:
        with conn.cursor() as cur:
            shelters, species, breeds = load_filters(cur, request.args.get("species", ""))
        return dict(shelters=shelters, species=species, breeds=breeds)
    finally:
        conn.close()


@app.get("/api/animals/<int:animal_id>")
@app.route("/animals/<int:animal_id>")
def animal_detail(animal_id: int):
    is_staff = session.get("role") == "staff"
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT a.animal_id, a.name, a.species, a.breed, a.sex,
                          a.birth_date, a.intake_date, a.status, a.shelter_id,
                          DATEDIFF(CURDATE(), a.intake_date) AS days_in_shelter,
                          s.name AS shelter_name, s.address AS shelter_address, s.phone AS shelter_phone
                   FROM animal a
                   JOIN shelter s ON a.shelter_id = s.shelter_id
                   WHERE a.animal_id = %s""",
                (animal_id,),
            )
            animal = cur.fetchone()
            if not animal:
                return action_result("Animal not found.", "danger", url_for("browse"), status=404)

            if is_staff:
                cur.execute(
                    """SELECT animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost
                       FROM medical_record WHERE animal_id = %s ORDER BY record_no ASC""",
                    (animal_id,),
                )
            else:
                cur.execute(
                    """SELECT animal_id, record_no, record_type, visit_date
                       FROM medical_record WHERE animal_id = %s ORDER BY record_no ASC""",
                    (animal_id,),
                )
            medical_records = cur.fetchall()

            cur.execute(
                "SELECT 1 FROM application WHERE animal_id = %s AND status = 'approved' LIMIT 1",
                (animal_id,),
            )
            has_approved = cur.fetchone() is not None

            my_apps = []
            if session.get("role") == "adopter" and session.get("adopter_id"):
                cur.execute(
                    """SELECT ap.application_id, ap.apply_date, ap.status, ado.adoption_id, ado.adoption_date, ado.fee
                       FROM application ap
                       LEFT JOIN adoption ado ON ap.application_id = ado.application_id
                       WHERE ap.animal_id = %s AND ap.adopter_id = %s
                       ORDER BY ap.application_id DESC""",
                    (animal_id, session["adopter_id"]),
                )
                my_apps = cur.fetchall()
    finally:
        conn.close()

    has_active_app = any(a["status"] in ("pending", "approved") for a in my_apps)
    reserved_by_other = has_approved and not has_active_app
    if wants_api():
        return dict(animal=animal, medicalRecords=medical_records, includesInternalMedicalNotes=is_staff,
                    myApplications=my_apps, hasApprovedApplication=has_approved)
    return render_template(
        "animal_detail.html",
        animal=animal,
        medical_records=medical_records,
        includes_internal_notes=is_staff,
        my_apps=my_apps,
        has_approved=has_approved,
        has_active_app=has_active_app,
        reserved_by_other=reserved_by_other,
        today=today_in_taipei(),
    )


@app.post("/api/applications")
@app.post("/animals/<int:animal_id>/apply")
@require_adopter
def submit_application(animal_id: int | None = None):
    if animal_id is None:
        animal_id = submitted_form().get("animal_id", type=int)
    if not animal_id or animal_id < 1:
        return action_result("Valid animal ID is required.", "danger", url_for("browse"))
    detail_url = url_for("animal_detail", animal_id=animal_id)
    adopter_id = session["adopter_id"]
    conn = get_db()
    try:
        with conn.cursor() as cur:
            # Lock animal row to serialize concurrent applications cleanly
            cur.execute(
                "SELECT animal_id, status FROM animal WHERE animal_id = %s FOR UPDATE",
                (animal_id,),
            )
            animal = cur.fetchone()
            if not animal:
                conn.rollback()
                return action_result("Animal not found.", "danger", url_for("browse"), status=404)
            if animal["status"] != "available":
                conn.rollback()
                return action_result("This animal has already been adopted and cannot receive new applications.",
                                     "warning", detail_url, status=409)

            cur.execute(
                """SELECT application_id FROM application
                   WHERE adopter_id = %s AND animal_id = %s AND status IN ('pending', 'approved')
                   LIMIT 1""",
                (adopter_id, animal_id),
            )
            if cur.fetchone():
                conn.rollback()
                return action_result("You already have an active pending or approved application for this animal.",
                                     "warning", detail_url, status=409)

            cur.execute(
                "SELECT application_id FROM application WHERE animal_id = %s AND status = 'approved' LIMIT 1",
                (animal_id,),
            )
            if cur.fetchone():
                conn.rollback()
                return action_result("This animal already has an approved application and is currently reserved.",
                                     "warning", detail_url, status=409)

            today = today_in_taipei()
            cur.execute(
                """INSERT INTO application (apply_date, status, adopter_id, animal_id)
                   VALUES (%s, 'pending', %s, %s)""",
                (today, adopter_id, animal_id),
            )
            app_id = cur.lastrowid
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return action_result(f"Application #{app_id} submitted on {today}.", "success", detail_url,
                         {"application_id": app_id, "apply_date": today}, status=201)


@app.get("/api/my-applications")
@app.route("/my-applications")
@require_adopter
def my_applications():
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT ap.application_id, ap.apply_date, ap.status, ap.animal_id,
                          an.name AS animal_name, an.species, an.breed, an.sex,
                          an.status AS animal_status, s.name AS shelter_name,
                          ado.adoption_id, ado.adoption_date, ado.fee
                   FROM application ap
                   JOIN animal an ON ap.animal_id = an.animal_id
                   JOIN shelter s ON an.shelter_id = s.shelter_id
                   LEFT JOIN adoption ado ON ap.application_id = ado.application_id
                   WHERE ap.adopter_id = %s
                   ORDER BY ap.apply_date DESC, ap.application_id DESC""",
                (session["adopter_id"],),
            )
            apps = cur.fetchall()
    finally:
        conn.close()
    if wants_api():
        return jsonify(apps)
    return render_template("my_applications.html", applications=apps)


# -------------------- STAFF WORKFLOW ROUTES --------------------
@app.get("/api/staff/stats")
@app.get("/api/staff/applications")
@app.get("/api/staff/adopters")
@app.route("/staff")
@require_staff
def staff_console():
    sub_tab = request.args.get("tab", "queue")
    status_filter = request.args.get("status", "pending")
    if status_filter not in ("pending", "approved", "rejected", "all"):
        status_filter = "pending"
    selected_id = request.args.get("app_id", type=int)

    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT
                     (SELECT COUNT(*) FROM animal WHERE status = 'available') AS available_count,
                     (SELECT COUNT(*) FROM animal WHERE status = 'adopted') AS adopted_count,
                     (SELECT COUNT(*) FROM application WHERE status = 'pending') AS pending_count,
                     (SELECT COUNT(*) FROM application WHERE status = 'approved') AS approved_count,
                     (SELECT COUNT(*) FROM application WHERE status = 'rejected') AS rejected_count,
                     (SELECT COUNT(*) FROM shelter) AS shelter_count,
                     (SELECT COUNT(*) FROM animal) AS animal_count,
                     (SELECT COUNT(*) FROM adopter) AS adopter_count,
                     (SELECT COUNT(*) FROM application) AS application_count,
                     (SELECT COUNT(*) FROM adoption) AS adoption_count,
                     (SELECT COUNT(*) FROM medical_record) AS medical_record_count,
                     (SELECT COUNT(*) FROM animal a WHERE a.status = 'available'
                        AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id)) AS no_apps_count"""
            )
            stats = cur.fetchone()

            where_sql = "" if status_filter == "all" else "WHERE ap.status = %s"
            params = [] if status_filter == "all" else [status_filter]
            order_sql = (
                "ORDER BY ap.apply_date ASC, ap.application_id ASC"
                if status_filter == "pending"
                else "ORDER BY ap.apply_date DESC, ap.application_id DESC"
            )
            cur.execute(
                f"""SELECT ap.application_id, ap.apply_date, ap.status,
                           ad.adopter_id, ad.name AS adopter_name, ad.phone AS adopter_phone,
                           ad.email AS adopter_email, ad.address AS adopter_address,
                           ad.housing_type, ad.has_yard,
                           an.animal_id, an.name AS animal_name, an.species, an.breed, an.sex, an.shelter_id,
                           an.intake_date, an.status AS animal_status,
                           s.name AS shelter_name,
                           ado.adoption_id, ado.adoption_date, ado.fee,
                           EXISTS (
                             SELECT 1 FROM application other
                             WHERE other.animal_id = ap.animal_id
                               AND other.application_id != ap.application_id
                               AND other.status = 'approved'
                           ) AS has_other_approved
                    FROM application ap
                    JOIN adopter ad ON ap.adopter_id = ad.adopter_id
                    JOIN animal an ON ap.animal_id = an.animal_id
                    JOIN shelter s ON an.shelter_id = s.shelter_id
                    LEFT JOIN adoption ado ON ap.application_id = ado.application_id
                    {where_sql}
                    {order_sql}""",
                params,
            )
            applications = cur.fetchall()

            selected_app = None
            if applications:
                selected_app = next(
                    (a for a in applications if a["application_id"] == selected_id),
                    applications[0],
                )

            cur.execute(
                """SELECT ad.adopter_id, ad.name, ad.email, ad.phone, ad.address,
                          ad.housing_type, ad.has_yard, COUNT(ap.application_id) AS app_count
                   FROM adopter ad
                   LEFT JOIN application ap ON ad.adopter_id = ap.adopter_id
                   GROUP BY ad.adopter_id
                   ORDER BY ad.adopter_id ASC"""
            )
            adopters = cur.fetchall()

            cur.execute(
                """SELECT a.animal_id, a.name, a.species, a.breed, a.intake_date,
                          s.name AS shelter_name, DATEDIFF(CURDATE(), a.intake_date) AS days_in_shelter
                   FROM animal a
                   JOIN shelter s ON a.shelter_id = s.shelter_id
                   WHERE a.status = 'available' AND a.intake_date IS NOT NULL
                   ORDER BY days_in_shelter DESC
                   LIMIT 5"""
            )
            longest_waiting = cur.fetchall()
    finally:
        conn.close()

    if request.path == "/api/staff/applications":
        return jsonify([dict(row, has_yard=bool(row["has_yard"]),
                             has_other_approved_application=bool(row["has_other_approved"]))
                        for row in applications])
    if request.path == "/api/staff/adopters":
        return jsonify([dict(row, has_yard=bool(row["has_yard"]), application_count=row["app_count"])
                        for row in adopters])
    if request.path == "/api/staff/stats":
        return dict(summary=stats, longestWaiting=longest_waiting, noApplicationsCount=stats["no_apps_count"])
    return render_template(
        "staff.html",
        sub_tab=sub_tab,
        status_filter=status_filter,
        stats=stats,
        applications=applications,
        selected_app=selected_app,
        adopters=adopters,
        longest_waiting=longest_waiting,
        today=today_in_taipei(),
    )


@app.patch("/api/staff/applications/<int:app_id>/decision")
@app.post("/staff/applications/<int:app_id>/decision")
@require_staff
def decide_application(app_id: int):
    decision = (submitted_form().get("decision") or "").strip()
    selected_url = url_for("staff_console", app_id=app_id)
    if decision not in ("approved", "rejected", "release"):
        return action_result("Decision must be 'approved', 'rejected', or 'release'.", "danger", selected_url)

    conn = get_db()
    try:
        with conn.cursor() as cur:
            existing, animal = lock_application_and_animal(cur, app_id)
            if not existing:
                conn.rollback()
                return action_result("Application not found.", "danger", selected_url, status=404)
            cur.execute("SELECT adoption_id FROM adoption WHERE application_id = %s FOR UPDATE", (app_id,))
            if cur.fetchone():
                conn.rollback()
                return action_result("Cannot change status of an application with a completed adoption.",
                                     "warning", selected_url, status=409)

            if decision == "release" and existing["status"] != "approved":
                conn.rollback()
                return action_result("Only an approved application can release a reservation.",
                                     "warning", selected_url, status=409)

            if decision == "approved":
                if animal["status"] != "available":
                    conn.rollback()
                    return action_result("Cannot approve: animal is already adopted.", "warning", selected_url, status=409)

                cur.execute(
                    """SELECT application_id FROM application
                       WHERE animal_id = %s AND application_id != %s AND status = 'approved'
                       LIMIT 1 FOR UPDATE""",
                    (existing["animal_id"], app_id),
                )
                other = cur.fetchone()
                if other:
                    conn.rollback()
                    return action_result(
                        f"Cannot approve: animal is already reserved by application #{other['application_id']}.",
                        "warning", selected_url, status=409,
                    )

            next_status = "rejected" if decision == "release" else decision
            cur.execute("UPDATE application SET status = %s WHERE application_id = %s", (next_status, app_id))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    message = (
        f"Approval canceled for application #{app_id}. The reservation was released."
        if decision == "release" else f"Application #{app_id} marked as {decision}."
    )
    return action_result(message, "success", url_for("staff_console", status=next_status, app_id=app_id),
                         {"application_id": app_id, "status": next_status})


@app.post("/api/staff/adoptions/complete")
@app.post("/staff/adoptions/complete")
@require_staff
def complete_adoption():
    form = submitted_form()
    app_id = form.get("application_id", type=int)
    adoption_date = (form.get("adoption_date") or "").strip()
    fee_raw = (form.get("fee") or "0").strip()
    approval_url = url_for("staff_console", status="approved", app_id=app_id)

    try:
        fee = float(fee_raw) if fee_raw != "" else 0.0
    except ValueError:
        fee = -1.0

    if not app_id or not math.isfinite(fee) or fee < 0 or not is_valid_iso_date(adoption_date):
        return action_result("Please provide a valid application, non-negative fee, and YYYY-MM-DD date.",
                             "danger", approval_url)
    if adoption_date > today_in_taipei():
        return action_result("Adoption date cannot be in the future.", "danger", approval_url)

    conn = get_db()
    try:
        with conn.cursor() as cur:
            app_row, animal_row = lock_application_and_animal(cur, app_id)
            if not app_row:
                conn.rollback()
                return action_result("Application not found.", "danger", approval_url, status=404)

            if app_row["status"] != "approved":
                conn.rollback()
                return action_result("Only approved applications can be completed.", "warning", approval_url, status=409)
            if animal_row["status"] != "available":
                conn.rollback()
                return action_result("This animal has already been adopted by another application; transaction rolled back.",
                                     "warning", approval_url, status=409)
            if adoption_date < str(app_row["apply_date"]):
                conn.rollback()
                return action_result("Adoption date cannot be earlier than application date.", "danger", approval_url)

            cur.execute("SELECT adoption_id FROM adoption WHERE application_id = %s FOR UPDATE", (app_id,))
            if cur.fetchone():
                conn.rollback()
                return action_result("This application already has a recorded adoption.", "warning", approval_url, status=409)

            cur.execute(
                "INSERT INTO adoption (adoption_date, fee, application_id) VALUES (%s, %s, %s)",
                (adoption_date, round(fee, 2), app_id),
            )
            adoption_id = cur.lastrowid

            cur.execute(
                "UPDATE animal SET status = 'adopted' WHERE animal_id = %s AND status = 'available'",
                (app_row["animal_id"],),
            )
            if cur.rowcount != 1:
                conn.rollback()
                return action_result("Failed to update animal status atomically; transaction rolled back.",
                                     "danger", approval_url, status=409)

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return action_result(
        f"Adoption #{adoption_id} recorded on {adoption_date} (NT${fee:.2f}). Animal #{app_row['animal_id']} is now adopted.",
        "success", approval_url,
        {"adoption_id": adoption_id, "adoption_date": adoption_date, "fee": round(fee, 2),
         "animal_id": app_row["animal_id"], "application_id": app_id}, status=201,
    )


@app.post("/api/staff/medical-records")
@app.post("/staff/medical-records")
@require_staff
def add_medical_record():
    form = submitted_form()
    animal_id = form.get("animal_id", type=int)
    record_type = (form.get("record_type") or "").strip()
    visit_date = (form.get("visit_date") or "").strip()
    diagnosis = (form.get("diagnosis") or "").strip()
    treatment = (form.get("treatment") or "").strip()
    cost_raw = (form.get("cost") or "0").strip()
    detail_url = url_for("animal_detail", animal_id=animal_id or 1)

    try:
        cost = float(cost_raw) if cost_raw != "" else 0.0
    except ValueError:
        cost = -1.0

    if not animal_id or not record_type or not diagnosis or not treatment or not math.isfinite(cost) or cost < 0 or not is_valid_iso_date(visit_date):
        return action_result("Please complete all medical record fields with valid values.", "danger", detail_url)

    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT intake_date FROM animal WHERE animal_id = %s FOR UPDATE",
                (animal_id,),
            )
            animal = cur.fetchone()
            if not animal:
                conn.rollback()
                return action_result("Animal not found.", "danger", url_for("browse"), status=404)
            if animal["intake_date"] and visit_date < str(animal["intake_date"]):
                conn.rollback()
                return action_result(
                    f"Visit date ({visit_date}) cannot precede listing date ({animal['intake_date']}).",
                    "danger", detail_url,
                )

            cur.execute(
                "SELECT COALESCE(MAX(record_no), 0) AS max_no FROM medical_record WHERE animal_id = %s",
                (animal_id,),
            )
            next_no = cur.fetchone()["max_no"] + 1
            cur.execute(
                """INSERT INTO medical_record
                   (animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                (animal_id, next_no, record_type, visit_date, diagnosis, treatment, round(cost, 2)),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return action_result(f"Added medical record #{next_no}.", "success", detail_url,
                         {"record_no": next_no, "animal_id": animal_id}, status=201)


# -------------------- DATABASE & SQL EXPLORER --------------------
TABLES = ("shelter", "animal", "adopter", "application", "adoption", "medical_record")


def read_table_counts(cur):
    counts = {}
    for table in TABLES:
        cur.execute(f"SELECT COUNT(*) AS cnt FROM `{table}`")
        counts[table] = cur.fetchone()["cnt"]
    return counts


@app.get("/api/database/overview")
def database_overview():
    conn = get_db(readonly=True)
    try:
        with conn.cursor() as cur:
            counts = read_table_counts(cur)
            cur.execute(
                """SELECT COALESCE(SUM(sex IS NULL), 0) AS animal_null_sex,
                          COALESCE(SUM(birth_date IS NULL), 0) AS animal_null_birth_date,
                          COALESCE(SUM(intake_date IS NULL), 0) AS animal_null_intake_date,
                          COALESCE(SUM(status = 'adopted'), 0) AS animal_adopted_count,
                          COALESCE(SUM(status = 'available'), 0) AS animal_available_count,
                          (SELECT COUNT(*) FROM adopter WHERE has_yard = 1) AS adopters_with_yard,
                          (SELECT COUNT(*) FROM adopter WHERE has_yard = 0) AS adopters_without_yard
                   FROM animal"""
            )
            integrity = cur.fetchone()
            cur.execute(
                """SELECT
                    (SELECT COUNT(*) FROM animal a LEFT JOIN shelter s USING(shelter_id) WHERE s.shelter_id IS NULL) +
                    (SELECT COUNT(*) FROM application ap LEFT JOIN adopter ad USING(adopter_id) WHERE ad.adopter_id IS NULL) +
                    (SELECT COUNT(*) FROM application ap LEFT JOIN animal a USING(animal_id) WHERE a.animal_id IS NULL) +
                    (SELECT COUNT(*) FROM adoption d LEFT JOIN application ap USING(application_id) WHERE ap.application_id IS NULL) +
                    (SELECT COUNT(*) FROM medical_record mr LEFT JOIN animal a USING(animal_id) WHERE a.animal_id IS NULL)
                    AS violations"""
            )
            violations = cur.fetchone()["violations"]
        return dict(counts=counts, integrity=integrity, foreignKeyViolations=violations, dialect="MySQL")
    finally:
        conn.close()


def run_readonly_query(sql):
    stripped = re.sub(r"--[^\n]*", " ", sql)
    stripped = re.sub(r"/\*[\s\S]*?\*/", " ", stripped)
    stripped = re.sub(r"'(?:''|[^'])*'", "''", stripped).strip()
    if not stripped or ";" in stripped or not re.match(r"^(SELECT|WITH)\b", stripped, re.I):
        return {"error": "Only a single read-only SELECT (or WITH ... SELECT) statement is permitted."}, 400
    if re.search(r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|GRANT|REVOKE|OUTFILE|DUMPFILE)\b", stripped, re.I):
        return {"error": "Data-modifying or administrative SQL keywords are not permitted."}, 400
    if session.get("role") != "staff" and re.search(
        r"\b(adopter|application|adoption|medical_record|information_schema)\b", stripped, re.I
    ):
        return {"error": "Staff access required: this query references restricted tables. Sign in as Staff to run it."}, 403

    started = perf_counter()
    conn = get_db(readonly=True)
    try:
        with conn.cursor() as cur:
            cur.execute("SET SESSION MAX_EXECUTION_TIME = 1500")
            cur.execute(sql)
            rows = cur.fetchmany(201)
            columns = [column[0] for column in cur.description] if cur.description else []
        return dict(columns=columns, rows=rows[:200], rowCount=min(len(rows), 200), maxRows=200,
                    truncated=len(rows) > 200, durationMs=round((perf_counter() - started) * 1000, 2)), 200
    except pymysql.MySQLError as exc:
        return {"error": str(exc)}, 400
    finally:
        conn.close()


@app.post("/api/database/custom-query")
def api_custom_query():
    payload = submitted_form()
    try:
        encoded = payload.get("sqlBase64")
        sql = base64.b64decode(encoded, validate=True).decode("utf-8") if encoded else payload.get("sql", "")
    except (UnicodeDecodeError, ValueError, binascii.Error):
        return jsonify(error="Invalid SQL encoding."), 400
    return run_readonly_query(sql.strip().rstrip(";"))


@app.post("/api/staff/reset-db")
@require_staff
def api_reset_snapshot():
    from import_csv import import_all

    import_all()
    return database_overview()


@app.get("/api/database/queries/<qid>")
@app.route("/database", methods=["GET", "POST"])
def database_explorer(qid=None):
    is_staff = session.get("role") == "staff"
    qid = qid or request.args.get("q", "q1")
    custom_sql = ""
    custom_rows = None
    custom_columns = None
    custom_error = None
    restricted_note = None

    if request.method == "POST":
        custom_sql = (request.form.get("sql") or "").strip().rstrip(";")
        custom, _ = run_readonly_query(custom_sql)
        custom_rows = custom.get("rows")
        custom_columns = custom.get("columns")
        custom_error = custom.get("error")

    conn = get_db()
    try:
        with conn.cursor() as cur:
            counts = read_table_counts(cur) if not wants_api() else {}

            if qid == "q2":
                title = "Query 2: Five Available Animals Waiting Longest"
                sql_display = (
                    "SELECT animal_id, name, species, intake_date,\n"
                    "       DATEDIFF(CURDATE(), intake_date) AS days_in_shelter\n"
                    "FROM animal WHERE status = 'available'\n"
                    "ORDER BY days_in_shelter DESC LIMIT 5;"
                )
                cur.execute(
                    """SELECT animal_id, name, species, intake_date,
                              DATEDIFF(CURDATE(), intake_date) AS days_in_shelter
                       FROM animal WHERE status = 'available' AND intake_date IS NOT NULL
                       ORDER BY days_in_shelter DESC LIMIT 5"""
                )
            elif qid == "q3":
                title = "Query 3: Available Animals With Zero Applications"
                sql_display = (
                    "SELECT a.animal_id, a.name, a.species FROM animal a\n"
                    "WHERE a.status = 'available'\n"
                    "  AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id);"
                )
                cur.execute(
                    """SELECT a.animal_id, a.name, a.species, a.breed, a.intake_date
                       FROM animal a WHERE a.status = 'available'
                         AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id)
                       ORDER BY a.intake_date ASC LIMIT 25"""
                )
            elif qid == "q4":
                title = "Query 4: Pending Applications Queue (Oldest First)"
                sql_display = (
                    "SELECT ap.application_id, ap.apply_date, ad.name AS adopter_name, ad.phone, an.name AS animal_name\n"
                    "FROM application ap JOIN adopter ad ON ap.adopter_id = ad.adopter_id\n"
                    "JOIN animal an ON ap.animal_id = an.animal_id\n"
                    "WHERE ap.status = 'pending' ORDER BY ap.apply_date ASC;"
                )
                if is_staff:
                    cur.execute(
                        """SELECT ap.application_id, ap.apply_date, ad.name AS adopter_name,
                                  ad.phone, an.name AS animal_name
                           FROM application ap
                           JOIN adopter ad ON ap.adopter_id = ad.adopter_id
                           JOIN animal an ON ap.animal_id = an.animal_id
                           WHERE ap.status = 'pending'
                           ORDER BY ap.apply_date ASC, ap.application_id ASC"""
                    )
                else:
                    restricted_note = "Adopter contact details are masked for non-staff sessions. Sign in as Staff to view contact fields."
                    cur.execute(
                        """SELECT ap.application_id, ap.apply_date,
                                  'Restricted (Staff Only)' AS adopter_name,
                                  'Restricted (Staff Only)' AS phone,
                                  an.name AS animal_name
                           FROM application ap
                           JOIN animal an ON ap.animal_id = an.animal_id
                           WHERE ap.status = 'pending'
                           ORDER BY ap.apply_date ASC, ap.application_id ASC"""
                    )
            elif qid == "q5":
                target_id = (
                    request.args.get("adopter_id", 1, type=int)
                    if is_staff
                    else session.get("adopter_id")
                )
                title = f"Query 5: Adopter #{target_id} Application History (LEFT JOIN adoption)" if target_id else "Query 5: Adopter Application History (LEFT JOIN adoption)"
                sql_display = (
                    "SELECT ap.application_id, an.name AS animal_name, ap.apply_date, ap.status, ado.adoption_date\n"
                    "FROM application ap JOIN animal an ON ap.animal_id = an.animal_id\n"
                    "LEFT JOIN adoption ado ON ap.application_id = ado.application_id\n"
                    f"WHERE ap.adopter_id = {int(target_id) if target_id else 0} ORDER BY ap.apply_date DESC;"
                )
                if target_id:
                    cur.execute(
                        """SELECT ap.application_id, an.name AS animal_name,
                                  ap.apply_date, ap.status, ado.adoption_date
                           FROM application ap
                           JOIN animal an ON ap.animal_id = an.animal_id
                           LEFT JOIN adoption ado ON ap.application_id = ado.application_id
                           WHERE ap.adopter_id = %s
                           ORDER BY ap.apply_date DESC, ap.application_id DESC""",
                        (target_id,),
                    )
                else:
                    if wants_api():
                        return dict(id=qid, title=title, sql=sql_display, rows=[], totalCount=0,
                                    restrictedNotice="Sign in as an Adopter (to view your own history) or Staff (to inspect any adopter).")
                    preset_rows = []
                    preset_cols = []
                    return render_template(
                        "database.html",
                        counts=counts,
                        qid=qid,
                        query_title=title,
                        query_sql=sql_display,
                        preset_rows=preset_rows,
                        preset_cols=preset_cols,
                        custom_sql=custom_sql,
                        custom_rows=custom_rows,
                        custom_columns=custom_columns,
                        custom_error=custom_error,
                    )
            else:
                qid = "q1"
                title = "Query 1: Available Animals View (available_animals)"
                sql_display = "SELECT * FROM available_animals LIMIT 25;"
                cur.execute("SELECT * FROM available_animals LIMIT 25")

            preset_rows = cur.fetchall()
            preset_cols = [d[0] for d in cur.description] if cur.description else []
            if wants_api():
                total = len(preset_rows)
                if qid == "q1":
                    cur.execute("SELECT COUNT(*) AS n FROM available_animals")
                    total = cur.fetchone()["n"]
                elif qid == "q3":
                    cur.execute("""SELECT COUNT(*) AS n FROM animal a WHERE a.status = 'available'
                                   AND NOT EXISTS (SELECT 1 FROM application ap WHERE ap.animal_id = a.animal_id)""")
                    total = cur.fetchone()["n"]
                note = f"Showing {len(preset_rows):,} rows out of {total:,}" if total > len(preset_rows) else None
                return dict(id=qid, title=title, sql=sql_display, rows=preset_rows, totalCount=total,
                            showingNote=note, restrictedNotice=restricted_note)
    finally:
        conn.close()

    return render_template(
        "database.html",
        counts=counts,
        qid=qid,
        query_title=title,
        query_sql=sql_display,
        preset_rows=preset_rows,
        preset_cols=preset_cols,
        custom_sql=custom_sql,
        custom_rows=custom_rows,
        custom_columns=custom_columns,
        custom_error=custom_error,
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=True)
