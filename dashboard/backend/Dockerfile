# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS engine
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY src ./src
RUN npm run build

FROM python:3.13-slim-bookworm
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DASHBOARD_ARTIFACT_ROOT=/var/lib/mlv-artifacts
COPY --from=engine /usr/local/bin/node /usr/local/bin/node
COPY --from=engine /app/dist ./dist
COPY package.json ./package.json
COPY datasets ./datasets
COPY dashboard/engine ./dashboard/engine
COPY dashboard/backend/requirements.txt /tmp/requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 && rm -rf /var/lib/apt/lists/* && node --version
RUN pip install --no-cache-dir -r /tmp/requirements.txt && useradd --system --uid 10001 --create-home dashboard && mkdir -p /var/lib/mlv-artifacts && chown dashboard:dashboard /var/lib/mlv-artifacts
COPY dashboard/backend/app ./dashboard/backend/app
USER dashboard
WORKDIR /app/dashboard/backend
EXPOSE 8000
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--workers","1","--no-access-log"]
