const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { ingestSignal } = require('../../ingestion/processor');

const signalSchema = Joi.object({
  component_id: Joi.string().max(255).required(),
  component_type: Joi.string().valid('RDBMS', 'API', 'CACHE', 'QUEUE', 'MCP_HOST', 'NOSQL', 'OTHER').default('OTHER'),
  error_code: Joi.string().max(100).optional(),
  error_message: Joi.string().max(2000).optional(),
  error_rate: Joi.number().min(0).max(1).optional(),
  latency_ms: Joi.number().min(0).optional(),
  queue_depth: Joi.number().min(0).optional(),
  metadata: Joi.object().optional(),
}).options({ stripUnknown: true });

// Single signal
router.post('/', async (req, res, next) => {
  try {
    const { error, value } = signalSchema.validate(req.body);
    if (error) return res.status(400).json({ error: 'Validation Error', message: error.message });

    const accepted = ingestSignal(value);
    if (!accepted) {
      return res.status(503).json({
        error: 'BufferFull',
        message: 'System under high load. Please retry.',
        retryAfter: 1,
      });
    }
    res.status(202).json({ status: 'accepted' });
  } catch (err) { next(err); }
});

// Batch signals (up to 500)
router.post('/batch', async (req, res, next) => {
  try {
    const signals = req.body;
    if (!Array.isArray(signals) || signals.length === 0) {
      return res.status(400).json({ error: 'Expected a non-empty array of signals' });
    }
    if (signals.length > 500) {
      return res.status(400).json({ error: 'Batch size exceeds 500' });
    }

    let accepted = 0, rejected = 0;
    for (const sig of signals) {
      const { error, value } = signalSchema.validate(sig);
      if (error) { rejected++; continue; }
      ingestSignal(value) ? accepted++ : rejected++;
    }
    res.status(202).json({ accepted, rejected });
  } catch (err) { next(err); }
});

module.exports = router;
