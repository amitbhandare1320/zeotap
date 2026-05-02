/**
 * Work Item State Machine using the State Pattern.
 * Valid transitions: OPEN → INVESTIGATING → RESOLVED → CLOSED
 * CLOSED requires a complete RCA object.
 */

const STATES = {
  OPEN: 'OPEN',
  INVESTIGATING: 'INVESTIGATING',
  RESOLVED: 'RESOLVED',
  CLOSED: 'CLOSED',
};

// ─── State Classes ─────────────────────────────────────────────────────────────
class WorkItemState {
  constructor(name) { this.name = name; }
  transition(targetState, context) {
    throw new Error(`Cannot transition from ${this.name} to ${targetState}`);
  }
  toJSON() { return this.name; }
}

class OpenState extends WorkItemState {
  constructor() { super(STATES.OPEN); }
  transition(targetState) {
    if (targetState === STATES.INVESTIGATING) return new InvestigatingState();
    throw new InvalidTransitionError(this.name, targetState);
  }
}

class InvestigatingState extends WorkItemState {
  constructor() { super(STATES.INVESTIGATING); }
  transition(targetState) {
    if (targetState === STATES.RESOLVED) return new ResolvedState();
    if (targetState === STATES.OPEN) return new OpenState(); // allow re-open
    throw new InvalidTransitionError(this.name, targetState);
  }
}

class ResolvedState extends WorkItemState {
  constructor() { super(STATES.RESOLVED); }
  transition(targetState, context = {}) {
    if (targetState === STATES.CLOSED) {
      validateRCA(context.rca); // throws if invalid
      return new ClosedState();
    }
    if (targetState === STATES.INVESTIGATING) return new InvestigatingState(); // re-open
    throw new InvalidTransitionError(this.name, targetState);
  }
}

class ClosedState extends WorkItemState {
  constructor() { super(STATES.CLOSED); }
  transition(targetState) {
    throw new InvalidTransitionError(this.name, targetState, 'Closed items cannot be reopened');
  }
}

// ─── RCA Validation ───────────────────────────────────────────────────────────
function validateRCA(rca) {
  if (!rca) {
    throw new RCARequiredError('RCA object is required before closing a Work Item');
  }
  const required = ['incident_start', 'incident_end', 'root_cause_category', 'fix_applied', 'prevention_steps'];
  const missing = required.filter((f) => !rca[f] || String(rca[f]).trim() === '');
  if (missing.length > 0) {
    throw new RCARequiredError(`RCA is incomplete. Missing fields: ${missing.join(', ')}`);
  }
  if (new Date(rca.incident_end) <= new Date(rca.incident_start)) {
    throw new RCARequiredError('incident_end must be after incident_start');
  }
}

// ─── Error Classes ─────────────────────────────────────────────────────────────
class InvalidTransitionError extends Error {
  constructor(from, to, detail) {
    super(detail || `Cannot transition from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
    this.statusCode = 400;
  }
}

class RCARequiredError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RCARequiredError';
    this.statusCode = 422;
  }
}

// ─── Factory ──────────────────────────────────────────────────────────────────
function createState(stateName) {
  switch (stateName) {
    case STATES.OPEN: return new OpenState();
    case STATES.INVESTIGATING: return new InvestigatingState();
    case STATES.RESOLVED: return new ResolvedState();
    case STATES.CLOSED: return new ClosedState();
    default: throw new Error(`Unknown state: ${stateName}`);
  }
}

module.exports = {
  STATES,
  createState,
  validateRCA,
  InvalidTransitionError,
  RCARequiredError,
};
