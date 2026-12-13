# FurEver Home — Python / Flask / Jinja / Bootstrap / MySQL

This folder implements the exact technology stack specified in **Final Proposal – Part III**:
- **Backend**: Python 3.10+ & Flask
- **Templates**: Jinja2
- **UI Framework**: Bootstrap 5 (responsive mobile menu + desktop navigation)
- **Database**: MySQL 8.0+ (`PyMySQL`)

The classroom deployment can serve the original React interface through the same
Flask server by enabling `FUREVER_ORIGINAL_UI=1` and providing the Vite build
in `dist/` or `FUREVER_UI_DIST`. Both interfaces use the same MySQL data and
adoption workflow. The original Jinja and Bootstrap pages remain at `/classic`.

See the [repository setup](../README.md#run-the-classroom-version-locally) to run
the classroom interface. The steps below also work for the standalone Jinja and
Bootstrap interface.

## Quick Start (Local Machine)

1. **Create and activate a virtual environment**
   ```bash
   cd flask_app
   python3 -m venv .venv
   source .venv/bin/activate   # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```

2. **Configure MySQL environment variables**
   ```bash
   cp .env.example .env
   # Edit .env and set MYSQL_USER, MYSQL_PASSWORD, SECRET_KEY, STAFF_ACCESS_CODE
   ```

3. **Load the schema and the six initial CSV files into a fresh MySQL database**
   The importer uses the repository's `seed/` directory. Set `FUREVER_SEED_DIR`
   to use another directory with the same filenames. Importing replaces the
   contents of all six tables in the configured database.
   ```bash
   python import_csv.py
   ```
   Expected row counts:
   - `shelter`: 33
   - `animal`: 8,766
   - `adopter`: 100
   - `application`: 140
   - `adoption`: 100
   - `medical_record`: 100

4. **Run the Flask web application**
   ```bash
   waitress-serve --listen=127.0.0.1:5000 app:app
   ```
   Open `http://127.0.0.1:5000`.

## Demo Credentials
- **Adopter Sign In**: `adopter001@example.invalid` (or quick test buttons `#001`, `#002`, `#041`)
- **Staff Access Code**: `STAFF-2026` (override with `STAFF_ACCESS_CODE` in `.env`)

## Concurrency & Business Rules
- **Single Approved Application per Animal**: Enforced inside MySQL transactions using `SELECT ... FOR UPDATE` on the `animal` row so two adopters cannot both be approved or apply once an animal is reserved.
- **Atomic Adoption Completion**: The server inserts the adoption and marks the animal adopted in a single MySQL transaction. If the animal has already been adopted, the staff page shows a conflict and leaves the data unchanged.
- **Reservation Release**: Staff can cancel an approval before completion. The application closes as rejected and the animal can receive applications again. Completion dates must be between the application date and the current date in Taiwan.
- **Consistent Status Labels**: Both Browse cards and Animal Detail view show `Reserved` / `Reserved (Pending Completion)` when an `available` animal has an `approved` application, and `Available Matches` counts only open (non-reserved) animals.
