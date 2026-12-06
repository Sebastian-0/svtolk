FROM node:20-slim AS tv
WORKDIR /tv
COPY tv/package.json tv/package-lock.json ./
RUN npm ci
COPY tv/ ./
RUN npm run build

FROM python:3.12-slim

WORKDIR /app
COPY server/pyproject.toml server/
COPY server/src server/src
RUN pip install --no-cache-dir ./server
COPY --from=tv /tv/dist /app/tv

ENV SVTSUBS_DATA_DIR=/data \
    SVTSUBS_TV_APP_DIR=/app/tv \
    HOME=/tmp
EXPOSE 8000
CMD ["svtsubs"]
