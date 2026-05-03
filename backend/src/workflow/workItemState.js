/**
 * STATE PATTERN — Work Item Lifecycle
 * OPEN → INVESTIGATING → RESOLVED → CLOSED
 *
 * Exports:
 *   createState(stateName)  — factory for pure (non-DB) state objects used in tests
 *   WorkItemStateMachine    — DB-backed state machine used by the API
 *   validateRCA(rca)        — standalone RCA validation (throws RCARequiredError)
 *   STATES, InvalidTransitionError, RCARequiredError
 */

const postgres = require('../storage/postgres');
const logger = require('../logger');

// ── Constants ──────────────────────────────────────────────────────────────────
const STATES = {
  OPEN: 'OPEN',
  INVESTIGATING: 'INVESTIGATING',
  RESOLVED: 'RESOLVED',
  CLOSED: 'CLOSED',
};

// ── Custom errors ──────────────────────────────────────────────────────────────
class InvalidTransitionError extends Error {
  constructor(from, to) {
    super(`TRANSITION_BLOCKED: Cannot transition from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

class RCARequiredError extends Error {
  constructor(msg) {
    super(msg || 'RCA_REQUIRED: RCA must be submitted before closing an incident');
    this.name = 'RCARequiredError';
  }
}

// ── RCA Validation (pure, synchronous) ────────────────────────────────────────
const REQUIRED_RCA_FIELDS = ['incident_start', 'incident_end', 'root_cause_category', 'fix_applied', 'prevention_steps'];

function validateRCA(rca) {
  if (!rca) throw new RCARequiredError('RCA object is missing');

  const missing = REQUIRED_RCA_FIELDS.filter(f => !rca[f] || String(rca[f]).trim() === '');
  if (missing.length) throw new RCARequiredError(`RCA missing required fields: ${missing.join(', ')}`);

  const start = new Date(rca.incident_start);
  const end = new Date(rca.incident_end);
  if (isNaN(start) || isNaN(end)) throw new RCARequiredError('RCA dates are invalid');
  if (end <= start) throw new RCARequiredError('RCA incident_end must be after incident_start');
}

// ── Pure State classes (for unit tests — no DB calls) ─────────────────────────
const VALID_TRANSITIONS = {
  [STATES.OPEN]: [STATES.INVESTIGATING],
  [STATES.INVESTIGATING]: [STATES.RESOLVED, STATES.OPEN],
  [STATES.RESOLVED]: [STATES.CLOSED],
  [STATES.CLOSED]: [],
};

class State {
  constructor(name) { this.name = name; }

  transition(newState, payload = {}) {
    const allowed = VALID_TRANSITIONS[this.name] || [];
    if (!allowed.includes(newState)) {
      throw new InvalidTransitionError(this.name, newState);
    }
    if (newState === STATES.CLOSED) {
      validateRCA(payload.rca); // throws RCARequiredError if invalid
    }
    return createState(newState);
  }
}

function createState(stateName) {
  if (!STATES[stateName]) throw new Error(`Unknown state: ${stateName}`);
  return new State(stateName);
}

// ── DB-backed State Machine (used by API routes) ───────────────────────────────
async function dbTransition(workItemId, newStatus, payload = {}) {
  const result = await postgres.query('SELECT * FROM work_items WHERE id = $1', [workItemId]);
  if (!result.rows.length) throw new Error('Work item not found');
  const workItem = result.rows[0];

  // Validate transition is structurally valid (no DB calls)
  const allowed = VALID_TRANSITIONS[workItem.status] || [];
  if (!allowed.includes(newStatus)) {
    throw new InvalidTransitionError(workItem.status, newStatus);
  }

  // DB-specific extra guard for CLOSED: RCA record must exist in DB
  if (newStatus === STATES.CLOSED) {
    const rcaCheck = await postgres.query(
      'SELECT id FROM rca_records WHERE work_item_id = $1', [workItemId]
    );
    if (!rcaCheck.rows.length) {
      throw new Error('TRANSITION_BLOCKED: RCA must be submitted before closing an incident');
    }
  }

  const sets = ['status = $2', 'updated_at = NOW()'];
  const values = [workItemId, newStatus];
  let pi = 3;
  if (newStatus === STATES.RESOLVED) { sets.push(`resolved_at = $${pi++}`); values.push(new Date()); }
  if (newStatus === STATES.CLOSED) { sets.push(`closed_at = $${pi++}`); values.push(new Date()); }

  const updated = await postgres.query(
    `UPDATE work_items SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, values
  );
  logger.info('Work item transition', { id: workItemId, from: workItem.status, to: newStatus });
  return updated.rows[0];
}

class WorkItemStateMachine {
  static async transition(workItemId, newStatus, payload = {}) {
    return dbTransition(workItemId, newStatus, payload);
  }
}

module.exports = {
  createState,
  validateRCA,
  STATES,
  InvalidTransitionError,
  RCARequiredError,
  WorkItemStateMachine,
};
