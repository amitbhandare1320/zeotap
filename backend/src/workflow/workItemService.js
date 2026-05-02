const { v4: uuidv4 } = require('uuid');
const { getPgPool, getMongoDb, getRedisClient } = require('../storage/connections');
const { createState, STATES, validateRCA, InvalidTransitionError, RCARequiredError } = require('./stateMachine');
const { getAlertStrategy } = require('./alertStrategy');
const logger = require('../observability/logger');
const { broadcastWorkItemUpdate } = require('../api/websocket');

const CACHE_TTL = 300; // 5 min
const DASHBOARD_KEY = 'dashboard:active_incidents';

/**
 * Create a new Work Item in PostgreSQL (transactional).
 * Also writes to Redis cache and notifies WebSocket clients.
 */
async function createWorkItem(componentId, signals) {
  const strategy = getAlertStrategy(componentId);
  const firstSignal = signals[0];
  const severity = strategy.getSeverity(firstSignal);
  const id = uuidv4();

  const pool = getPgPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO work_items (id, component_id, severity, status, signal_count, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       RETURNING *`,
      [id, componentId, severity, STATES.OPEN, signals.length]
    );
    await client.query('COMMIT');

    const workItem = result.rows[0];
    await invalidateDashboardCache();
    await cacheWorkItem(workItem);
    broadcastWorkItemUpdate('CREATED', workItem);
    logger.info(`Work item created: ${id} for ${componentId} [${severity}]`);
    return workItem;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transition a Work Item's state. Uses State Pattern + transactional DB write.
 */
async function transitionWorkItem(id, targetState, rcaData = null) {
  const pool = getPgPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock the row for update
    const { rows } = await client.query(
      'SELECT * FROM work_items WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!rows.length) throw Object.assign(new Error('Work item not found'), { statusCode: 404 });

    const workItem = rows[0];
    const currentState = createState(workItem.status);

    // State machine transition (validates RCA if going to CLOSED)
    currentState.transition(targetState, { rca: rcaData });

    // Build update
    const now = new Date();
    const updates = { status: targetState, updated_at: now };
    if (targetState === STATES.RESOLVED) updates.resolved_at = now;
    if (targetState === STATES.CLOSED) updates.closed_at = now;

    const updatedRow = await client.query(
      `UPDATE work_items SET status=$1, updated_at=$2, resolved_at=$3, closed_at=$4 WHERE id=$5 RETURNING *`,
      [updates.status, updates.updated_at, updates.resolved_at || workItem.resolved_at, updates.closed_at || workItem.closed_at, id]
    );

    // If closing, persist RCA record
    let rca = null;
    if (targetState === STATES.CLOSED && rcaData) {
      const mttr = calculateMTTR(workItem.created_at, rcaData.incident_end);
      const rcaRow = await client.query(
        `INSERT INTO rca_records (id, work_item_id, incident_start, incident_end, root_cause_category, fix_applied, prevention_steps, mttr_minutes, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) RETURNING *`,
        [uuidv4(), id, rcaData.incident_start, rcaData.incident_end,
         rcaData.root_cause_category, rcaData.fix_applied, rcaData.prevention_steps, mttr]
      );
      rca = rcaRow.rows[0];
    }

    await client.query('COMMIT');

    const updated = updatedRow.rows[0];
    if (rca) updated.rca = rca;

    await cacheWorkItem(updated);
    await invalidateDashboardCache();
    broadcastWorkItemUpdate('UPDATED', updated);
    return updated;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function calculateMTTR(startTime, endTimeStr) {
  const start = new Date(startTime);
  const end = new Date(endTimeStr);
  return Math.round((end - start) / 60000);
}

async function getWorkItems(filters = {}) {
  const pool = getPgPool();
  let query = `
    SELECT w.*, r.root_cause_category, r.mttr_minutes
    FROM work_items w
    LEFT JOIN rca_records r ON r.work_item_id = w.id
    WHERE 1=1
  `;
  const params = [];
  let i = 1;

  if (filters.status) { query += ` AND w.status = $${i++}`; params.push(filters.status); }
  if (filters.severity) { query += ` AND w.severity = $${i++}`; params.push(filters.severity); }

  query += ` ORDER BY CASE w.severity WHEN 'P0' THEN 1 WHEN 'P1' THEN 2 WHEN 'P2' THEN 3 ELSE 4 END, w.created_at DESC`;
  if (filters.limit) { query += ` LIMIT $${i++}`; params.push(filters.limit); }

  const { rows } = await pool.query(query, params);
  return rows;
}

async function getWorkItemById(id) {
  // Try cache first
  const cached = await getCachedWorkItem(id);
  if (cached) return cached;

  const pool = getPgPool();
  const { rows } = await pool.query(
    `SELECT w.*, r.incident_start, r.incident_end, r.root_cause_category,
            r.fix_applied, r.prevention_steps, r.mttr_minutes, r.submitted_at as rca_submitted_at
     FROM work_items w LEFT JOIN rca_records r ON r.work_item_id = w.id
     WHERE w.id = $1`,
    [id]
  );
  if (!rows.length) return null;

  // Attach raw signals from MongoDB
  const mongo = getMongoDb();
  const signals = await mongo.collection('raw_signals')
    .find({ work_item_id: id })
    .sort({ received_at: -1 })
    .limit(200)
    .toArray();

  const result = { ...rows[0], signals };
  await cacheWorkItem(result);
  return result;
}

async function updateSignalCount(id, count) {
  const pool = getPgPool();
  await pool.query(
    'UPDATE work_items SET signal_count = signal_count + $1, updated_at = NOW() WHERE id = $2',
    [count, id]
  );
}

// ─── Cache Helpers ─────────────────────────────────────────────────────────────
async function cacheWorkItem(workItem) {
  try {
    const redis = getRedisClient();
    await redis.setEx(`wi:${workItem.id}`, CACHE_TTL, JSON.stringify(workItem));
  } catch {}
}

async function getCachedWorkItem(id) {
  try {
    const redis = getRedisClient();
    const raw = await redis.get(`wi:${id}`);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

async function invalidateDashboardCache() {
  try {
    const redis = getRedisClient();
    await redis.del(DASHBOARD_KEY);
  } catch {}
}

async function getDashboardState() {
  try {
    const redis = getRedisClient();
    const cached = await redis.get(DASHBOARD_KEY);
    if (cached) return JSON.parse(cached);

    const items = await getWorkItems({ status: null, limit: 100 });
    const activeItems = items.filter(i => i.status !== STATES.CLOSED);
    const data = {
      active_incidents: activeItems,
      stats: {
        total: items.length,
        open: items.filter(i => i.status === STATES.OPEN).length,
        investigating: items.filter(i => i.status === STATES.INVESTIGATING).length,
        resolved: items.filter(i => i.status === STATES.RESOLVED).length,
        closed: items.filter(i => i.status === STATES.CLOSED).length,
        p0: items.filter(i => i.severity === 'P0').length,
        p1: items.filter(i => i.severity === 'P1').length,
      },
      refreshed_at: new Date().toISOString(),
    };
    await redis.setEx(DASHBOARD_KEY, 30, JSON.stringify(data)); // cache 30s
    return data;
  } catch {
    return getWorkItems({ limit: 50 });
  }
}

module.exports = {
  createWorkItem,
  transitionWorkItem,
  getWorkItems,
  getWorkItemById,
  updateSignalCount,
  getDashboardState,
};
