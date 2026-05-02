/**
 * STATE PATTERN — Work Item Lifecycle
 * OPEN → INVESTIGATING → RESOLVED → CLOSED
 * Each state encapsulates valid transitions and guards.
 */

const postgres = require('../storage/postgres');
const redis = require('../storage/redis');
const logger = require('../logger');

const STATES = { OPEN: 'OPEN', INVESTIGATING: 'INVESTIGATING', RESOLVED: 'RESOLVED', CLOSED: 'CLOSED' };

class WorkItemState {
  constructor(workItem) {
    this.workItem = workItem;
  }
  async transition(newStatus, payload = {}) {
    throw new Error(`Invalid transition from ${this.workItem.status} to ${newStatus}`);
  }
}

class OpenState extends WorkItemState {
  async transition(newStatus, payload) {
    if (newStatus === STATES.INVESTIGATING) {
      return transitionTo(this.workItem, STATES.INVESTIGATING, {});
    }
    await super.transition(newStatus);
  }
}

class InvestigatingState extends WorkItemState {
  async transition(newStatus, payload) {
    if (newStatus === STATES.RESOLVED) {
      return transitionTo(this.workItem, STATES.RESOLVED, { resolved_at: new Date() });
    }
    if (newStatus === STATES.OPEN) {
      // Allow rollback to OPEN
      return transitionTo(this.workItem, STATES.OPEN, {});
    }
    await super.transition(newStatus);
  }
}

class ResolvedState extends WorkItemState {
  async transition(newStatus, payload) {
    if (newStatus === STATES.CLOSED) {
      // Guard: RCA must exist and be complete
      const rcaCheck = await postgres.query(
        'SELECT id FROM rca_records WHERE work_item_id = $1', [this.workItem.id]
      );
      if (!rcaCheck.rows.length) {
        throw new Error('TRANSITION_BLOCKED: RCA must be submitted before closing an incident');
      }
      return transitionTo(this.workItem, STATES.CLOSED, { closed_at: new Date() });
    }
    await super.transition(newStatus);
  }
}

class ClosedState extends WorkItemState {
  async transition(newStatus, payload) {
    throw new Error('TRANSITION_BLOCKED: Closed incidents cannot be reopened');
  }
}

async function transitionTo(workItem, newStatus, extra = {}) {
  const sets = ['status = $2', 'updated_at = NOW()'];
  const values = [workItem.id, newStatus];
  let paramIdx = 3;

  if (extra.resolved_at) { sets.push(`resolved_at = $${paramIdx++}`); values.push(extra.resolved_at); }
  if (extra.closed_at) { sets.push(`closed_at = $${paramIdx++}`); values.push(extra.closed_at); }

  const result = await postgres.query(
    `UPDATE work_items SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    values
  );
  const updated = result.rows[0];
  logger.info('Work item transition', { id: workItem.id, from: workItem.status, to: newStatus });

  // Invalidate dashboard cache
  await redis.setDashboardState(null).catch(() => {});

  return updated;
}

class WorkItemStateMachine {
  static getState(workItem) {
    switch (workItem.status) {
      case STATES.OPEN: return new OpenState(workItem);
      case STATES.INVESTIGATING: return new InvestigatingState(workItem);
      case STATES.RESOLVED: return new ResolvedState(workItem);
      case STATES.CLOSED: return new ClosedState(workItem);
      default: throw new Error(`Unknown state: ${workItem.status}`);
    }
  }

  static async transition(workItemId, newStatus, payload = {}) {
    const result = await postgres.query('SELECT * FROM work_items WHERE id = $1', [workItemId]);
    if (!result.rows.length) throw new Error('Work item not found');
    const workItem = result.rows[0];
    const state = WorkItemStateMachine.getState(workItem);
    return state.transition(newStatus, payload);
  }
}

module.exports = { WorkItemStateMachine, STATES };
