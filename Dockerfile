FROM python:3.12-slim AS tracking
RUN pip install --no-cache-dir mlflow==3.5.1 sqlalchemy==2.0.44

FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ app/
COPY data/splits.csv data/splits.csv
COPY --from=ui /ui/dist static/
CMD ["uvicorn", "app.api:app", "--host", "0.0.0.0", "--port", "8000"]
