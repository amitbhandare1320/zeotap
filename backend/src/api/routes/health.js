const express = require('express');
const router = express.Router();
const { getPgPool, getMongoDb, getRedisClient } = require('../../storage/connections');
const { getMetrics } = require('../../observability/metrics');
const { getConnectedClients } = require('../websocket');

router.get('/', async (req, res) => {
  const checks = {
    postgres: 'unknown',
    mongodb: 'unknown',
    redis: 'unknown',
  };

  try {
    const pool = getPgPool();
    await pool.query('SELECT 1');
    checks.postgres = 'healthy';
  } catch { checks.postgres = 'unhealthy'; }

  try {
    const mongo = getMongoDb();
    await mongo.command({ ping: 1 });
    checks.mongodb = 'healthy';
  } catch { checks.mongodb = 'unhealthy'; }

  try {
    const redis = getRedisClient();
    await redis.ping();
    checks.redis = 'healthy';
  } catch { checks.redis = 'unhealthy'; }

  const allHealthy = Object.values(checks).every(v => v === 'healthy');
  const metrics = getMetrics();

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'healthy' : 'degraded',
    checks,
    metrics,
    ws_clients: getConnectedClients(),
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
