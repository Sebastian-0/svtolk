FROM python:3.12-slim

WORKDIR /app
COPY server/pyproject.toml server/
COPY server/src server/src
RUN pip install --no-cache-dir ./server

ENV SVTSUBS_DATA_DIR=/data \
    HOME=/tmp
EXPOSE 8000
CMD ["svtsubs"]
