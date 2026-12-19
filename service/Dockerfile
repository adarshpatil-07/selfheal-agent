FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_PATH=/data/orders.db

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY common.py app.py worker.py ./
RUN mkdir -p /data

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
