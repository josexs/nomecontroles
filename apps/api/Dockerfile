# syntax=docker/dockerfile:1
# Nomecontroles API - production image (VPS/Traefik target)
# - Python 3.12 slim (compatible with project >=3.11; CI uses 3.12)
# - Production dependencies only (no dev/test tools)
# - Non-root runtime user
# - No secrets, no .env files
# - Single Uvicorn process via real entrypoint (factory mode)

FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

# Minimal files needed to install the package (pyproject references README.md).
COPY pyproject.toml README.md ./
COPY src ./src

RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir .

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH"

# Non-root user for runtime.
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid 10001 --home /nonexistent --shell /usr/sbin/nologin app

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv

# No .env, no secrets, no tests, no dev tools copied.
USER app

# Safe defaults; override via env (API_HOST/APP_ENV/MONGODB_URI etc.).
# Internal container port is fixed to 8000 (see compose/docs) to keep
# healthcheck/expose/Traefik routing coherent. Do not parameterize casually.
ENV APP_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=8000

EXPOSE 8000

# Graceful shutdown (uvicorn handles SIGTERM). Compose also sets init:true.
STOPSIGNAL SIGTERM

# Real entrypoint: nomecontroles_api.main.run() uses uvicorn factory + settings.api_host/api_port.
# Single process, no --reload.
CMD ["python", "-m", "nomecontroles_api.main"]
