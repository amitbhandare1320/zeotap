const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

const config = require('./config');
const logger = require('./logger');
const postgres = require('./storage/postgres');
const mongo = require('./storage/mongo');
const redis = require('./storage/redis');
const signalProcessor = require('./ingestion/signalProcessor');
const routes = require('./api/routes');
const { setupWebSocket } = require('./api/websocket');
const { startMetricsReporter, stopMetricsReporter } = require('./observability/metrics');

const app = express();

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'] }));
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, _res, next) => {
  logger.debug(`${req.method} ${req.path}`);
  next();
});

app.use('/api', routes);

// 404
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// Global error handler
app.use((err, _req, res, _next) => {
  logger.error('Unhandled error', { err: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Bootstrap ────────────────────────────────────────────────────────────────
async function bootstrap() {
  try {
    logger.info('🚀 Starting Incident Management System...');

    await postgres.initialize();
    await mongo.initialize();
    redis.getClient(); // Trigger connection

    const server = http.createServer(app);
    setupWebSocket(server);

    signalProcessor.start();
    startMetricsReporter();

    server.listen(config.port, () => {
      logger.info(`✅ IMS Backend running on port ${config.port}`);
      logger.info(`   HTTP API: http://localhost:${config.port}/api`);
      logger.info(`   WebSocket: ws://localhost:${config.port}/ws`);
      logger.info(`   Health: http://localhost:${config.port}/api/health`);
    });

    // Graceful shutdown
    const shutdown = async (signal) => {
      logger.info(`${signal} received — graceful shutdown`);
      stopMetricsReporter();
      signalProcessor.stop();
      server.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (err) {
    logger.error('Bootstrap failed', { err: err.message, stack: err.stack });
    process.exit(1);
  }
}

bootstrap();

module.exports = app; // for testing
