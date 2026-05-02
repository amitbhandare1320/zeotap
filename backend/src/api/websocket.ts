import { WebSocketServer, WebSocket } from 'ws';
import { WorkItem } from '../types';
import { logger } from '../observability/logger';
import { Server } from 'http';

let wss: WebSocketServer;

export function initWebSocket(server: Server): void {
  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    logger.info('WebSocket client connected');
    ws.on('error', (err) => logger.error('WS error', { err: err.message }));
    ws.on('close', () => logger.info('WebSocket client disconnected'));
  });
  logger.info('WebSocket server initialized');
}

export function broadcastWorkItemUpdate(item: WorkItem): void {
  if (!wss) return;
  const payload = JSON.stringify({ type: 'WORK_ITEM_UPDATE', data: item });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

export function broadcastDashboardUpdate(data: unknown): void {
  if (!wss) return;
  const payload = JSON.stringify({ type: 'DASHBOARD_UPDATE', data });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}
