const WebSocket = require('ws');
const signalProcessor = require('../ingestion/signalProcessor');
const logger = require('../logger');

function setupWebSocket(server) {
  const wss = new WebSocket.Server({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    logger.info('WebSocket client connected', { ip: req.socket.remoteAddress });
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => logger.info('WebSocket client disconnected'));
  });

  // Broadcast new signals to all connected dashboard clients
  signalProcessor.on('signal', (data) => {
    const message = JSON.stringify({ type: 'NEW_SIGNAL', ...data });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  });

  // Heartbeat to detect dead connections
  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on('close', () => clearInterval(interval));

  logger.info('WebSocket server initialized at /ws');
  return wss;
}

module.exports = { setupWebSocket };
