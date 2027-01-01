# Build from the top of the repository: docker build -f server/Dockerfile .
# The app is the same files on every kind of machine, so it is built once, without emulation.
FROM --platform=$BUILDPLATFORM node:24-slim AS app
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build:server

FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.10.5 /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /app/server
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --locked --no-dev

FROM python:3.14-slim
ENV PATH=/app/server/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app/server
COPY --from=build /app/server/.venv .venv
COPY contracts /app/contracts
COPY --from=app /app/dist-server /app/dist-server
COPY server ./
# Last, so that a new version alone rebuilds nothing.
ARG QUESTKEEP_VERSION=local
LABEL org.opencontainers.image.title=Questkeep org.opencontainers.image.version=$QUESTKEEP_VERSION org.opencontainers.image.source=https://github.com/sourpatchdad/questkeep
USER 10001:10001
EXPOSE 8080
CMD ["sh", "-c", "python manage.py ready && exec gunicorn questkeep.wsgi"]
