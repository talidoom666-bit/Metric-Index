FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ backend/
COPY catalog/ catalog/
COPY --from=frontend /build/dist frontend/dist
ENV METRIC_INDEX_DB=/data/metric-index.sqlite3 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8092
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8092"]
