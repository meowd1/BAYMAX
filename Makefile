.PHONY: test lint typecheck format-check build check

BACKEND_DIR := backend
WEB_DIR := web

lint:
	cd $(BACKEND_DIR) && uv run ruff check .
	cd $(BACKEND_DIR) && uv run ruff format --check .
	cd $(WEB_DIR) && npm run lint

typecheck:
	cd $(BACKEND_DIR) && uv run mypy baymax
	cd $(WEB_DIR) && npm run typecheck

format-check:
	cd $(WEB_DIR) && npm run format:check

test:
	cd $(BACKEND_DIR) && uv run pytest -q --cov=baymax --cov-fail-under=85
	cd $(WEB_DIR) && npm run test:cov

build:
	cd $(WEB_DIR) && npm run build

check: lint typecheck format-check test build
