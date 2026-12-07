FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

COPY pyproject.toml README.md ./
COPY src ./src
COPY data ./data
COPY rules ./rules

RUN pip install --no-cache-dir ".[excel,postgres,mysql]"

ENTRYPOINT ["goodtoload"]
CMD ["validate", "--config", "rules/ecommerce.yml", "--report-dir", "reports/latest", "--allow-issues"]
