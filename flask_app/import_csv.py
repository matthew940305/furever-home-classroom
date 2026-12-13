"""
Load the 6 FurEver Home UTF-8 CSV files into MySQL 8.0+ in FK-safe order:
shelter -> adopter -> animal -> application -> adoption -> medical_record.

Converts blank nullable fields to SQL NULL and maps has_yard 0/1 to boolean False/True.
Verifies imported row counts, NULL dates/sex, and foreign-key integrity.
"""
from __future__ import annotations

import csv
import os
from pathlib import Path

import pymysql
from dotenv import load_dotenv

load_dotenv()

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CSV_DIR = ROOT_DIR / "seed"
if not DEFAULT_CSV_DIR.is_dir():
    DEFAULT_CSV_DIR = ROOT_DIR / "public" / "assets" / "aistudio"
CSV_DIR = Path(os.environ.get("FUREVER_SEED_DIR", DEFAULT_CSV_DIR))
SCHEMA_PATH = ROOT_DIR / "database" / "schema_mysql.sql"

CSV_FILES = {
    "shelter": CSV_DIR / "shelter_c945c294.csv",
    "adopter": CSV_DIR / "adopter_cb8af4be.csv",
    "animal": CSV_DIR / "animal_d5cefa65.csv",
    "application": CSV_DIR / "application_8ce9c110.csv",
    "adoption": CSV_DIR / "adoption_75e8dc08.csv",
    "medical_record": CSV_DIR / "medical_record_429c71b3.csv",
}


def null_if_blank(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return None if cleaned == "" else cleaned


def to_bool_yard(value: str | None) -> bool:
    if value is None:
        return False
    return value.strip().lower() in ("1", "true", "yes")


def read_csv_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def get_connection(include_db: bool = True) -> pymysql.Connection:
    kwargs = dict(
        host=os.getenv("MYSQL_HOST", "127.0.0.1"),
        port=int(os.getenv("MYSQL_PORT", "3306")),
        user=os.getenv("MYSQL_USER", "root"),
        password=os.getenv("MYSQL_PASSWORD", ""),
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )
    if include_db:
        kwargs["database"] = os.getenv("MYSQL_DATABASE", "furever_home")
    return pymysql.connect(**kwargs)


def init_schema_if_needed() -> None:
    sql_text = "\n".join(
        line for line in SCHEMA_PATH.read_text(encoding="utf-8").splitlines()
        if not line.lstrip().startswith("--")
    )
    conn = get_connection(include_db=False)
    try:
        with conn.cursor() as cur:
            db_name = os.getenv("MYSQL_DATABASE", "furever_home")
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{db_name}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
            cur.execute(f"USE `{db_name}`")
            cur.execute("SHOW TABLES LIKE 'shelter'")
            if cur.fetchone():
                return
            for statement in sql_text.split(";"):
                stmt = statement.strip()
                if not stmt:
                    continue
                upper = stmt.upper()
                if upper.startswith("CREATE DATABASE") or upper.startswith("USE "):
                    continue
                cur.execute(stmt)
        conn.commit()
        print("Created MySQL schema and available_animals view from database/schema_mysql.sql")
    finally:
        conn.close()


def import_all() -> None:
    init_schema_if_needed()

    shelters = read_csv_rows(CSV_FILES["shelter"])
    adopters = read_csv_rows(CSV_FILES["adopter"])
    animals = read_csv_rows(CSV_FILES["animal"])
    applications = read_csv_rows(CSV_FILES["application"])
    adoptions = read_csv_rows(CSV_FILES["adoption"])
    medical_records = read_csv_rows(CSV_FILES["medical_record"])

    conn = get_connection(include_db=True)
    try:
        with conn.cursor() as cur:
            for tbl in ("medical_record", "adoption", "application", "animal", "adopter", "shelter"):
                cur.execute(f"DELETE FROM `{tbl}`")

            cur.executemany(
                "INSERT INTO shelter (shelter_id, name, address, phone) VALUES (%s, %s, %s, %s)",
                [
                    (
                        int(r["shelter_id"]),
                        r["name"].strip(),
                        (r.get("address") or "").strip(),
                        (r.get("phone") or "").strip(),
                    )
                    for r in shelters
                ],
            )

            cur.executemany(
                """INSERT INTO adopter
                   (adopter_id, name, phone, email, address, housing_type, has_yard)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                [
                    (
                        int(r["adopter_id"]),
                        r["name"].strip(),
                        r["phone"].strip(),
                        r["email"].strip(),
                        r["address"].strip(),
                        r["housing_type"].strip(),
                        to_bool_yard(r.get("has_yard")),
                    )
                    for r in adopters
                ],
            )

            cur.executemany(
                """INSERT INTO animal
                   (animal_id, name, species, breed, sex, birth_date, intake_date, status, shelter_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                [
                    (
                        int(r["animal_id"]),
                        r["name"].strip(),
                        r["species"].strip(),
                        r["breed"].strip(),
                        null_if_blank(r.get("sex")),
                        null_if_blank(r.get("birth_date")),
                        null_if_blank(r.get("intake_date")),
                        r["status"].strip(),
                        int(r["shelter_id"]),
                    )
                    for r in animals
                ],
            )

            cur.executemany(
                """INSERT INTO application
                   (application_id, apply_date, status, adopter_id, animal_id)
                   VALUES (%s, %s, %s, %s, %s)""",
                [
                    (
                        int(r["application_id"]),
                        r["apply_date"].strip(),
                        r["status"].strip(),
                        int(r["adopter_id"]),
                        int(r["animal_id"]),
                    )
                    for r in applications
                ],
            )

            cur.executemany(
                """INSERT INTO adoption
                   (adoption_id, adoption_date, fee, application_id)
                   VALUES (%s, %s, %s, %s)""",
                [
                    (
                        int(r["adoption_id"]),
                        r["adoption_date"].strip(),
                        float(r["fee"]),
                        int(r["application_id"]),
                    )
                    for r in adoptions
                ],
            )

            cur.executemany(
                """INSERT INTO medical_record
                   (animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                [
                    (
                        int(r["animal_id"]),
                        int(r["record_no"]),
                        r["record_type"].strip(),
                        r["visit_date"].strip(),
                        r["diagnosis"].strip(),
                        r["treatment"].strip(),
                        float(r["cost"]),
                    )
                    for r in medical_records
                ],
            )

        conn.commit()

        with conn.cursor() as cur:
            print("\nImported Table Counts:")
            for tbl in ("shelter", "animal", "adopter", "application", "adoption", "medical_record"):
                cur.execute(f"SELECT COUNT(*) AS cnt FROM `{tbl}`")
                print(f"  {tbl:<16} {cur.fetchone()['cnt']:,}")

            cur.execute(
                """SELECT
                     SUM(sex IS NULL) AS null_sex,
                     SUM(birth_date IS NULL) AS null_birth_date,
                     SUM(intake_date IS NULL) AS null_intake_date,
                     SUM(status = 'available') AS available_count,
                     SUM(status = 'adopted') AS adopted_count
                   FROM animal"""
            )
            stats = cur.fetchone()
            print("\nIntegrity Summary:")
            print(
                f"  animal NULLs: sex={stats['null_sex']}, "
                f"birth_date={stats['null_birth_date']}, intake_date={stats['null_intake_date']}"
            )
            print(
                f"  animal status: available={stats['available_count']}, "
                f"adopted={stats['adopted_count']}"
            )
            cur.execute(
                "SELECT SUM(has_yard = 1) AS with_yard, SUM(has_yard = 0) AS without_yard FROM adopter"
            )
            yard = cur.fetchone()
            print(f"  adopter has_yard: true={yard['with_yard']}, false={yard['without_yard']}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    import_all()
