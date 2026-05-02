const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { initWebSocket } = require('./websocket');
const signalRoutes = require('./routes/signals');
const workItemRoutes = require('./routes/workItems');
const healthRoutes = require('./routes/health');
const logger = require('../observability/logger');

function createApp() {
  const app = express();

  // Security & performance middleware
  app.use(helmet({ crossOriginEmbedderPolicy: false }));
  app.use(compression());
  app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PATCH', 'DELETE'] }));
  app.use(express.json({ limit: '1mb' }));

  // Request logging
  app.use((req, res, next) => {
    if (req.path !== '/health') {
      logger.info(`${req.method} ${req.path}`);
    }
    next();
  });

  // Global rate limiter (per IP)
  const globalLimiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 60000,
    max: parseInt(process.env.RATE_LIMIT_MAX) || 5000,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      logger.warn(`Rate limit exceeded for IP: ${req.ip}`);
      res.status(429).json({ error: 'Too Many Requests', retryAfter: res.getHeader('Retry-After') });
    },
  });

  // Ingestion endpoint gets its own stricter rate limiter
  const ingestionLimiter = rateLimit({
    windowMs: 1000, // 1 second window
    max: 15000,     // 15k/sec max per IP (allows for batching)
    skip: (req) => req.path !== '/api/signals',
  });

  app.use(globalLimiter);
  app.use(ingestionLimiter);

  // Routes
  app.use('/health', healthRoutes);
  app.use('/api/signals', signalRoutes);
  app.use('/api/work-items', workItemRoutes);

  // Error handler
  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    logger.error(`${status} ${req.method} ${req.path}: ${err.message}`);
    res.status(status).json({
      error: err.name || 'InternalServerError',
      message: err.message,
    });
  });

  const server = http.createServer(app);
  initWebSocket(server);

  return { app, server };
}

module.exports = { createApp };
