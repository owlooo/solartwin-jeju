# ==============================================================================
# SolarTwin JEJU - Multi-Stage Production Dockerfile for Google Cloud Run
# Stage 1: Build React + Three.js Frontend SPA
# Stage 2: Python 3.12 Slim Runtime with FastAPI, Google ADK 2.16.0, BigQuery, Vertex AI
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Frontend Build
# ------------------------------------------------------------------------------
FROM node:20-slim AS frontend-builder

WORKDIR /build/frontend

# Copy package manifests and install dependencies
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# Copy frontend source code and configuration
COPY frontend/ ./

# Build production bundle to /build/frontend/dist
RUN npm run build


# ------------------------------------------------------------------------------
# Stage 2: Backend Runtime
# ------------------------------------------------------------------------------
FROM python:3.12-slim

WORKDIR /app

# Configure Python environment
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    PORT=8080

# Install ca-certificates and curl for healthcheck and secure outbound API calls
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install Python requirements
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend application package
COPY backend/ /app/backend/

# Copy essential data directories & verified clean parquet dataset
COPY data/presets/ /app/data/presets/
COPY data/manifests/ /app/data/manifests/
COPY data/pvdaq_2107_clean.parquet /app/data/pvdaq_2107_clean.parquet

# Copy compiled frontend SPA from Stage 1
COPY --from=frontend-builder /build/frontend/dist /app/frontend/dist

# Expose default Cloud Run container port
EXPOSE 8080

# Launch FastAPI server bound to Cloud Run dynamic $PORT (default 8080)
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
