FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:0.5 /uv /usr/local/bin/uv

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY . .
RUN uv sync --frozen --no-dev

# Download LiveKit TurnDetector / Silero / inference assets cleanly at build time
RUN .venv/bin/python -m baymax.agent.worker download-files || true

EXPOSE 8000

CMD [".venv/bin/python", "start_cloud.py"]
