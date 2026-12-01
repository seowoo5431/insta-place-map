.PHONY: install run test lint fmt smoke clean

install:
	python3 -m pip install -r requirements-dev.txt

run:
	python3 -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

test:
	GEOCODE_PROVIDER=offline python3 -m pytest -q

lint:
	python3 -m ruff check app tests

smoke:
	curl -s http://127.0.0.1:8000/api/health && echo
	curl -s http://127.0.0.1:8000/api/places | head -c 400 && echo

clean:
	rm -f app/data/places.db
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
