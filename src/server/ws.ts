import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

interface ClientMeta {
  ws: WebSocket;
  organizationId: string;
}

const orgClients = new Map<string, Set<WebSocket>>();
let wss: WebSocketServer | null = null;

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

    if (orgId) {
      if (!orgClients.has(orgId)) {
        orgClients.set(orgId, new Set());
      }
      orgClients.get(orgId)!.add(ws);
    }

    const meta: ClientMeta = { ws, organizationId: orgId };

    ws.send(
      JSON.stringify({
        type: 'connection:ready',
        payload: { organizationId: orgId, connectedAt: new Date().toISOString() },
      })
    );

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'subscribe' && typeof msg.organizationId === 'string') {
          if (meta.organizationId && orgClients.has(meta.organizationId)) {
            orgClients.get(meta.organizationId)!.delete(ws);
          }
          meta.organizationId = msg.organizationId;
          if (!orgClients.has(meta.organizationId)) {
            orgClients.set(meta.organizationId, new Set());
          }
          orgClients.get(meta.organizationId)!.add(ws);
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      if (meta.organizationId && orgClients.has(meta.organizationId)) {
        orgClients.get(meta.organizationId)!.delete(ws);
      }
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
