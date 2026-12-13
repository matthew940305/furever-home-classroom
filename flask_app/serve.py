"""Serve the shared FurEver Home interface through Flask."""

import os
from pathlib import Path

from dotenv import load_dotenv
from waitress import serve

def main():
    flask_dir = Path(__file__).resolve().parent
    load_dotenv(flask_dir.parent / ".classroom" / "flask.env")
    load_dotenv(flask_dir / ".env")
    os.environ.setdefault("FUREVER_ORIGINAL_UI", "1")

    from app import app, UI_DIST

    if os.environ["FUREVER_ORIGINAL_UI"] == "1" and not (UI_DIST / "index.html").is_file():
        raise SystemExit("Frontend build missing. Run pnpm install --frozen-lockfile and pnpm build from the repository root.")
    serve(app, host="127.0.0.1", port=int(os.getenv("FUREVER_FLASK_PORT", "5000")))

if __name__ == "__main__":
    main()
