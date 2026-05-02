const express = require('express');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const router = express.Router();

const signalProcessor = require('../ingestion/signalProcessor');
const postgres = require('../storage/postgres');
const mongo = require('../storage/mongo');
const redis = require('../storage/redis');
const { WorkItemStateMachine } = require('../workflow/workItemState');
const { submitRca, getRcaForWorkItem } = require('../workflow/rcaService');
const logger = require('../logger');
const config = require('../config');

// ─── Rate Limiter ─────────────────────────────────────────────────────────────
const ingestionLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many signals — rate limit exceeded. Retry after backoff.' },
});

// ─── Signal Ingestion ──────────────────────────────────────────────────────────
const signalSchema = Joi.object({
  componentId: Joi.string().required(),
  signalType: Joi.string().valid('ERROR', 'LATENCY_SPIKE', 'TIMEOUT', 'CRASH', 'DEGRADED').required(),
  severity: Joi.string().valid('P0', 'P1', 'P2', 'P3').optional(),
  message: Joi.string().required(),
  metadata: Joi.object().optional(),
  timestamp: Joi.date().iso().optional(),
  source: Joi.string().optional(),
});

const batchSignalSchema = Joi.array().items(signalSchema).min(1).max(1000);

router.post('/signals', ingestionLimiter, (req, res) => {
  const { error, value } = signalSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const accepted = signalProcessor.enqueue(value);
  if (!accepted) {
    return res.status(503).json({ error: 'System under high load — backpressure active. Retry with exponential backoff.' });
  }
  res.status(202).json({ message: 'Signal accepted', queued: signalProcessor.ringBuffer.length });
});

router.post('/signals/batch', ingestionLimiter, (req, res) => {
  const { error, value } = batchSignalSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  let accepted = 0;
  for (const sig of value) {
    if (signalProcessor.enqueue(sig)) accepted++;
  }
  res.status(202).json({ message: 'Batch accepted', accepted, total: value.length });
});

// ─── Work Items ────────────────────────────────────────────────────────────────
router.get('/work-items', async (req, res) => {
  try {
    const { status, severity, limit = 50, offset = 0 } = req.query;

    // Try cache first
    if (!status && !severity && parseInt(offset) === 0) {
      const cached = await redis.getDashboardState();
      if (cached) return res.json({ ...cached, source: 'cache' });
    }

    let query = 'SELECT wi.*, r.id as rca_id, r.mttr_seconds FROM work_items wi LEFT JOIN rca_records r ON wi.id = r.work_item_id WHERE 1=1';
    const params = [];
    let pi = 1;
    if (status) { query += ` AND wi.status = $${pi++}`; params.push(status); }
    if (severity) { query += ` AND wi.severity = $${pi++}`; params.push(severity); }
    query += ` ORDER BY CASE wi.severity WHEN 'P0' THEN 1 WHEN 'P1' THEN 2 WHEN 'P2' THEN 3 ELSE 4 END, wi.created_at DESC`;
    query += ` LIMIT $${pi++} OFFSET $${pi++}`;
    params.push(parseInt(limit), parseInt(offset));

    const result = await postgres.query(query, params);
    const countResult = await postgres.query('SELECT COUNT(*) FROM work_items');
    const payload = { items: result.rows, total: parseInt(countResult.rows[0].count) };

    // Cache for 30s
    if (!status && !severity && parseInt(offset) === 0) {
      await redis.setDashboardState(payload).catch(() => {});
    }

    res.json(payload);
  } catch (err) {
    logger.error('GET /work-items error', { err: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/work-items/:id', async (req, res) => {
  try {
    const result = await postgres.query(
      'SELECT wi.*, r.* FROM work_items wi LEFT JOIN rca_records r ON wi.id = r.work_item_id WHERE wi.id = $1',
      [req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Work item not found' });

    const signals = await mongo.getSignalsForWorkItem(req.params.id, 200);
    res.json({ workItem: result.rows[0], signals });
  } catch (err) {
    logger.error('GET /work-items/:id error', { err: err.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/work-items/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!status) return res.status(400).json({ error: 'status is required' });
    const updated = await WorkItemStateMachine.transition(req.params.id, status);
    res.json(updated);
  } catch (err) {
    if (err.message.startsWith('TRANSITION_BLOCKED')) {
      return res.status(422).json({ error: err.message });
    }
    logger.error('PATCH /work-items/:id/status error', { err: err.message });
    res.status(500).json({ error: err.message });
  }
});

// ─── RCA ───────────────────────────────────────────────────────────────────────
router.post('/rca', async (req, res) => {
  try {
    const rca = await submitRca(req.body);
    res.status(201).json(rca);
  } catch (err) {
    if (err.message.startsWith('RCA_VALIDATION_FAILED')) {
      return res.status(422).json({ error: err.message });
    }
    logger.error('POST /rca error', { err: err.message });
    res.status(500).json({ error: err.message });
  }
});

router.get('/rca/:workItemId', async (req, res) => {
  try {
    const rca = await getRcaForWorkItem(req.params.workItemId);
    if (!rca) return res.status(404).json({ error: 'No RCA found for this work item' });
    res.json(rca);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Health ────────────────────────────────────────────────────────────────────
router.get('/health', async (req, res) => {
  const [pg, mg, rd] = await Promise.all([
    postgres.healthCheck(),
    mongo.healthCheck(),
    redis.healthCheck(),
  ]);
  const stats = signalProcessor.getStats();
  const status = pg && mg && rd ? 'healthy' : 'degraded';
  res.status(pg && mg && rd ? 200 : 503).json({
    status,
    timestamp: new Date().toISOString(),
    services: { postgres: pg ? 'up' : 'down', mongodb: mg ? 'up' : 'down', redis: rd ? 'up' : 'down' },
    processor: stats,
  });
});

// ─── Metrics ───────────────────────────────────────────────────────────────────
router.get('/metrics', async (req, res) => {
  const throughput5s = await redis.getThroughputLastN(5);
  const stats = signalProcessor.getStats();
  res.json({
    signalsPerSec: Math.round(throughput5s / 5),
    throughputLast5s: throughput5s,
    ...stats,
  });
});

module.exports = router;
