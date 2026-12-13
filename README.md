# FurEver Home

FurEver Home is a classroom database project for browsing shelter animals,
tracking applications, and recording adoptions. The
[classroom site](https://furever.steadyaid.win/) uses the original React interface
served by Flask, with MySQL for application data. The same Flask server also
offers the Jinja and Bootstrap interface at `/classic`.

## Run the classroom version locally

Install **Node.js 24**, **pnpm 11**, **Python 3.10+**, and **MySQL 8.0+**.
Start MySQL, then run these commands from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
```

Copy `flask_app/.env.example` to `flask_app/.env`. Set `MYSQL_USER`,
`MYSQL_PASSWORD`, and `SECRET_KEY`. Use a dedicated MySQL schema for the
demo. The database account needs permission to create and populate the
configured schema. The default schema is `furever_home`.

### Windows PowerShell

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r flask_app/requirements.txt
.\.venv\Scripts\python.exe flask_app/import_csv.py
.\.venv\Scripts\python.exe flask_app/serve.py
```

### macOS and Linux

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r flask_app/requirements.txt
.venv/bin/python flask_app/import_csv.py
.venv/bin/python flask_app/serve.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000/). Set
`FUREVER_FLASK_PORT` if that port is in use. The importer loads six CSVs from
`seed/` into MySQL. Run the import once during setup. Running it again replaces
the existing records in those tables.

## Try the classroom workflow

- Sign in as `adopter001@example.invalid` to submit or review applications.
- Use **Staff Access** with the demo code `STAFF-2026` to review, approve,
  release a reservation, or complete an adoption.
- Open **Database & SQL** to view the schema, counts, and MySQL queries.

Local copies start with the same initial dataset as the classroom site. Actions
on a local copy are stored in that copy's MySQL database.

## Project layout

- `src/` contains the original React interface served at `/`.
- `flask_app/` contains the Flask API and the Jinja and Bootstrap interface.
- `database/` contains the MySQL schema and course queries.
- `seed/` contains the six CSVs. Shelter and animal data comes from
  [Taiwan's Ministry of Agriculture Animal Adoption Open Data (EIR065)](https://data.moa.gov.tw/open_detail.aspx?id=QcbUEzN6E6DL).
  Adopters, applications, completed adoptions, and medical records are synthetic.

The earlier React, Express, and SQLite version remains available with `pnpm dev`.
Use the Flask commands above to match the classroom site.
