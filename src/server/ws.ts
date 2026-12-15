import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { resolveWsSessionContext } from './auth.ts';

interface ClientMeta {
  ws: WebSocket;
  organizationId: string;
  authenticated: boolean;
  token: string;
  userId?: number;
}

const orgClients = new Map<string, Set<WebSocket>>();
const userClients = new Map<number, Set<WebSocket>>();
let wss: WebSocketServer | null = null;

function joinOrgRoom(meta: ClientMeta, newOrgId: string) {
  if (meta.organizationId && orgClients.has(meta.organizationId)) {
    const prev = orgClients.get(meta.organizationId)!;
    prev.delete(meta.ws);
    if (prev.size === 0) orgClients.delete(meta.organizationId);
  }
  meta.organizationId = newOrgId;
  if (newOrgId) {
    if (!orgClients.has(newOrgId)) {
      orgClients.set(newOrgId, new Set());
    }
    orgClients.get(newOrgId)!.add(meta.ws);
  }
}

function trackUserSocket(meta: ClientMeta, userId?: number) {
  if (meta.userId && userClients.has(meta.userId)) {
    const prev = userClients.get(meta.userId)!;
    prev.delete(meta.ws);
    if (prev.size === 0) userClients.delete(meta.userId);
  }
  meta.userId = userId;
  if (typeof userId === 'number') {
    if (!userClients.has(userId)) {
      userClients.set(userId, new Set());
    }
    userClients.get(userId)!.add(meta.ws);
  }
}

export function initWebSocketServer(server: HttpServer) {
  if (wss) return wss;

  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost:3000').pathname;
      if (pathname !== '/ws') return;
      wss?.handleUpgrade(req, socket, head, (ws) => {
        wss?.emit('connection', ws, req);
      });
    } catch {
      // Ignore malformed upgrade URLs
    }
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost:3000');
    const orgId = url.searchParams.get('organizationId') || '';
    const authHeader = req.headers.authorization;
    const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const token = (url.searchParams.get('token') || headerToken || '').trim();

    const meta: ClientMeta = {
      ws,
      organizationId: '',
      authenticated: false,
      token,
    };

    let authTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!meta.authenticated && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'auth:error', payload: { error: 'Authentication timeout' } }));
        ws.close(4001, 'Unauthorized');
      }
    }, 5000);

    const authenticateAndJoin = async (candidateToken: string, candidateOrgId: string) => {
      const res = await resolveWsSessionContext(candidateToken, candidateOrgId);
      if (ws.readyState !== WebSocket.OPEN) return;

      if (!res.authorized) {
        ws.send(JSON.stringify({ type: 'auth:error', payload: { error: res.error || 'Unauthorized' } }));
        if (!meta.authenticated) {
          ws.close(4001, 'Unauthorized');
        }
        return;
      }

      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }

      meta.authenticated = true;
      meta.token = candidateToken;
      trackUserSocket(meta, res.userId);
      joinOrgRoom(meta, res.organizationId);

      ws.send(
        JSON.stringify({
          type: 'connection:ready',
          payload: {
            organizationId: res.organizationId,
            authenticated: true,
            connectedAt: new Date().toISOString(),
          },
        })
      );
    };

    if (token && orgId) {
      void authenticateAndJoin(token, orgId);
    }

    ws.on('message', (raw) => {
      void (async () => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            organizationId?: string;
            token?: string;
          };
          if (msg.type === 'auth' && typeof msg.token === 'string' && typeof msg.organizationId === 'string') {
            await authenticateAndJoin(msg.token, msg.organizationId);
            return;
          }
          if (msg.type === 'subscribe' && typeof msg.organizationId === 'string') {
            const candidateToken = typeof msg.token === 'string' && msg.token.trim() ? msg.token.trim() : meta.token;
            await authenticateAndJoin(candidateToken, msg.organizationId);
          }
        } catch {
          // Ignore malformed client frames
        }
      })();
    });

    ws.on('close', () => {
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      if (meta.organizationId && orgClients.has(meta.organizationId)) {
        const set = orgClients.get(meta.organizationId)!;
        set.delete(ws);
        if (set.size === 0) orgClients.delete(meta.organizationId);
      }
      trackUserSocket(meta, undefined);
    });
  });

  return wss;
}

export function broadcastToOrganization(organizationId: string, event: { type: string; payload: unknown }) {
  const clients = orgClients.get(organizationId);
  if (!clients || clients.size === 0) return;

  const serialized = JSON.stringify(event);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

export function getActiveWebSocketCount(): number {
  let count = 0;
  for (const set of orgClients.values()) {
    count += set.size;
  }
  return count;
}

export function getUserWebSocketCount(userId: number): number {
  return userClients.get(userId)?.size ?? 0;
}

export function disconnectUserWebSockets(userId: number, reason = 'Session revoked'): number {
  const sockets = userClients.get(userId);
  if (!sockets || sockets.size === 0) return 0;
  let closed = 0;
  for (const client of [...sockets]) {
    try {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'auth:revoked', payload: { reason } }));
      }
      client.close(4001, reason);
      closed += 1;
    } catch {
      // Ignore already-closing sockets
    }
  }
  userClients.delete(userId);
  return closed;
}

export async function closeWebSocketServer(): Promise<void> {
  if (!wss) return;
  const activeWss = wss;
  wss = null;
  for (const client of activeWss.clients) {
    try {
      client.close(1001, 'Server shutting down');
    } catch {
      // Ignore
    }
  }
  orgClients.clear();
  userClients.clear();
  await new Promise<void>((resolve) => {
    activeWss.close(() => resolve());
  });
}
