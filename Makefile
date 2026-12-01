.PHONY: install install-postgres run test lint fmt smoke migrate-pg clean

install:
	python3 -m pip install -r requirements-dev.txt

install-postgres:
	python3 -m pip install -r requirements-postgres.txt

run:
	python3 -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

test:
	GEOCODE_PROVIDER=offline python3 -m pytest -q

lint:
	python3 -m ruff check app tests

smoke:
	curl -s http://127.0.0.1:8000/api/health && echo
	curl -s http://127.0.0.1:8000/api/places | head -c 400 && echo

# DATABASE_URL을 설정한 상태에서 SQLite 데이터를 Postgres로 옮긴다(자세한 절차: docs/migrations/README.md)
migrate-pg:
	psql "$$DATABASE_URL" -f docs/migrations/001_init_postgres.sql
	python3 scripts/copy_sqlite_to_postgres.py --sqlite $${SQLITE_PATH:-app/data/places.db} --dry-run

clean:
	rm -f app/data/places.db
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
