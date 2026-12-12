import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { apiV1Router } from './src/server/routes/index.ts';
import { initWebSocketServer } from './src/server/ws.ts';
import { ensureVehicleCatalogSeeded } from './src/server/seed.ts';

const PORT = 3000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Scoped CORS for same-origin / configured APP_URL
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (origin === process.env.APP_URL || origin.startsWith('http://localhost:'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, x-organization-id, x-telematics-token, x-telematics-signature'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Lightweight in-memory rate limiter for /api/v1/*
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  app.use('/api/v1', (req, res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > 300) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    next();
  });

  app.use('/api/v1', apiV1Router);

  const server = http.createServer(app);
  initWebSocketServer(server);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await ensureVehicleCatalogSeeded().catch((err) => {
    console.warn('Vehicle catalog seed deferred:', err);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FleetCore server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FleetCore server:', err);
  process.exit(1);
});
