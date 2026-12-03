FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/pyproject.toml server/
COPY server/src server/src
RUN pip install --no-cache-dir ./server

ENV SVTSUBS_DATA_DIR=/data \
    SVTSUBS_MEDIA_DIR=/media \
    HOME=/tmp
EXPOSE 8000
CMD ["svtsubs"]
