const express = require('express');
const router = express.Router();
const Joi = require('joi');
const {
  getWorkItems,
  getWorkItemById,
  transitionWorkItem,
  getDashboardState,
} = require('../../workflow/workItemService');
const { STATES } = require('../../workflow/stateMachine');

const rcaSchema = Joi.object({
  incident_start: Joi.date().iso().required(),
  incident_end: Joi.date().iso().required(),
  root_cause_category: Joi.string()
    .valid('INFRASTRUCTURE', 'APPLICATION', 'DATABASE', 'NETWORK', 'CONFIGURATION', 'EXTERNAL_DEPENDENCY', 'HUMAN_ERROR', 'UNKNOWN')
    .required(),
  fix_applied: Joi.string().min(10).max(5000).required(),
  prevention_steps: Joi.string().min(10).max(5000).required(),
});

// GET /api/work-items — list with optional filters
router.get('/', async (req, res, next) => {
  try {
    const { status, severity, limit } = req.query;
    const items = await getWorkItems({
      status: status || null,
      severity: severity || null,
      limit: limit ? parseInt(limit) : 50,
    });
    res.json(items);
  } catch (err) { next(err); }
});

// GET /api/work-items/dashboard — cached dashboard state
router.get('/dashboard', async (req, res, next) => {
  try {
    const state = await getDashboardState();
    res.json(state);
  } catch (err) { next(err); }
});

// GET /api/work-items/:id — full detail with signals
router.get('/:id', async (req, res, next) => {
  try {
    const item = await getWorkItemById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Work item not found' });
    res.json(item);
  } catch (err) { next(err); }
});

// PATCH /api/work-items/:id/transition — state transition
router.patch('/:id/transition', async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!Object.values(STATES).includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${Object.values(STATES).join(', ')}` });
    }

    // If closing, require RCA
    let rcaData = null;
    if (status === STATES.CLOSED) {
      const { error, value } = rcaSchema.validate(req.body.rca);
      if (error) {
        return res.status(422).json({
          error: 'RCARequiredError',
          message: `Cannot close: ${error.message}`,
        });
      }
      rcaData = value;
    }

    const updated = await transitionWorkItem(req.params.id, status, rcaData);
    res.json(updated);
  } catch (err) { next(err); }
});

module.exports = router;
