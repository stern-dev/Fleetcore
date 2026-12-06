# Deployment Guide

## Cloud SQL + Node.js / Vite Deployment
1. Set environment variables from `.env.example` (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `DEMO_TOKEN_SECRET`, optional `MPESA_*`).
2. Ensure `firebase-applet-config.json` is present for Firebase Auth verification.
3. Build client assets: `npm run build` (Vite outputs to `dist/` and copies `src/assets`).
4. Start production server: `npm start` (`tsx server.ts` serving API, WebSocket `/ws`, and static SPA on port `3000`).

## Docker / Django Blueprint Deployment
Use `blueprints/django/docker-compose.yml` for containerized PostgreSQL, Redis, Daphne ASGI, Celery Worker, Celery Beat, and Nginx reverse proxy.
