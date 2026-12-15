import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { closeDbPool } from './src/db/index.ts';
import { ensurePerformanceIndexes } from './src/db/indexes.ts';
import { logStartupEnvironmentSummary } from './src/server/env.ts';
import { apiErrorHandler, requestIdMiddleware } from './src/server/errors.ts';
import { apiV1Router } from './src/server/routes/index.ts';
import { ensureVehicleCatalogSeeded } from './src/server/seed.ts';
import { startBackgroundWatchdog } from './src/server/watchdog.ts';
import { closeWebSocketServer, initWebSocketServer } from './src/server/ws.ts';
import { DEFAULT_RATE_TIERS, SlidingWindowRateLimiter } from './src/shared/fleetIntelligence.ts';

const PORT = 3000;
let isShuttingDown = false;

export function isServerShuttingDown(): boolean {
  return isShuttingDown;
}

process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[server] Uncaught exception:', err);
});

async function startServer() {
  logStartupEnvironmentSummary();

  const app = express();
  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);

  // Protective security headers & scoped CORS for same-origin / configured APP_URL.
  // Note: X-Frame-Options is intentionally omitted so embedded preview iframes render cleanly.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=()');

    const origin = req.headers.origin;
    if (origin && (origin === process.env.APP_URL || origin.startsWith('http://localhost:'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Request-Id, x-organization-id, x-telematics-token, x-telematics-signature',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Content-Disposition');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  app.use('/api/v1', (req, res, next) => {
    if (isShuttingDown) {
      res.setHeader('Connection', 'close');
      return res.status(503).json({
        error: 'Server is restarting. Please retry shortly.',
        code: 'SERVICE_UNAVAILABLE',
        requestId: req.requestId || 'unknown',
      });
    }
    next();
  });

  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  // Tiered TTL-evicting in-memory rate limiter for /api/v1/*
  const rateLimiter = new SlidingWindowRateLimiter();
  app.use('/api/v1', (req, res, next) => {
    const ip = req.ip || 'unknown';
    const p = req.path || '';
    const tier =
      p.startsWith('/auth/login') ||
      p.startsWith('/auth/register') ||
      p.startsWith('/auth/password-reset') ||
      p.startsWith('/auth/demo')
        ? DEFAULT_RATE_TIERS.auth
        : p.startsWith('/telematics/gateway')
          ? DEFAULT_RATE_TIERS.gateway
          : DEFAULT_RATE_TIERS.api;

    const decision = rateLimiter.check(ip, tier);
    res.setHeader('X-RateLimit-Limit', String(decision.limit));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded for ${tier.name} tier. Try again in ${decision.retryAfterSec}s.`,
        code: 'RATE_LIMITED',
        requestId: req.requestId || 'unknown',
      });
    }
    next();
  });

  app.use('/api/v1', apiV1Router);
  // Catch malformed JSON / payload errors originating from express.json before reaching /api/v1
  app.use('/api', apiErrorHandler);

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

  app.use(apiErrorHandler);

  await ensureVehicleCatalogSeeded().catch((err) => {
    console.warn('Vehicle catalog seed deferred:', err);
  });

  await ensurePerformanceIndexes().catch((err) => {
    console.warn('Performance index setup deferred:', err);
  });

  const stopWatchdog = startBackgroundWatchdog();

  let shutdownPromise: Promise<void> | null = null;
  const gracefulShutdown = (signal: NodeJS.Signals) => {
    if (shutdownPromise) return;
    isShuttingDown = true;
    console.log(`[server] Received ${signal}; starting graceful shutdown...`);

    const forceTimer = setTimeout(() => {
      console.error('[server] Graceful shutdown timed out after 10s; exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceTimer.unref?.();

    shutdownPromise = (async () => {
      try {
        stopWatchdog();
        await closeWebSocketServer().catch((err) =>
          console.warn('[server] WebSocket close warning:', err),
        );
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
        await closeDbPool().catch((err) =>
          console.warn('[server] DB pool close warning:', err),
        );
        clearTimeout(forceTimer);
        console.log('[server] Shutdown complete.');
        process.exit(0);
      } catch (err) {
        console.error('[server] Error during shutdown:', err);
        process.exit(1);
      }
    })();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FleetCore server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FleetCore server:', err);
  process.exit(1);
});
