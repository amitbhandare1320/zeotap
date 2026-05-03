const {
  createState,
  validateRCA,
  STATES,
  InvalidTransitionError,
  RCARequiredError,
} = require('../src/workflow/workItemState');

describe('Work Item State Machine', () => {
  describe('Valid transitions', () => {
    test('OPEN → INVESTIGATING', () => {
      const state = createState(STATES.OPEN);
      const next = state.transition(STATES.INVESTIGATING);
      expect(next.name).toBe(STATES.INVESTIGATING);
    });

    test('INVESTIGATING → RESOLVED', () => {
      const state = createState(STATES.INVESTIGATING);
      const next = state.transition(STATES.RESOLVED);
      expect(next.name).toBe(STATES.RESOLVED);
    });

    test('RESOLVED → CLOSED with valid RCA', () => {
      const state = createState(STATES.RESOLVED);
      const rca = {
        incident_start: '2024-01-01T10:00:00Z',
        incident_end: '2024-01-01T12:00:00Z',
        root_cause_category: 'INFRASTRUCTURE',
        fix_applied: 'Restarted the service and patched the config',
        prevention_steps: 'Added monitoring alert and updated runbook',
      };
      const next = state.transition(STATES.CLOSED, { rca });
      expect(next.name).toBe(STATES.CLOSED);
    });

    test('INVESTIGATING → OPEN (re-open)', () => {
      const state = createState(STATES.INVESTIGATING);
      const next = state.transition(STATES.OPEN);
      expect(next.name).toBe(STATES.OPEN);
    });
  });

  describe('Invalid transitions', () => {
    test('OPEN → RESOLVED throws InvalidTransitionError', () => {
      const state = createState(STATES.OPEN);
      expect(() => state.transition(STATES.RESOLVED)).toThrow(InvalidTransitionError);
    });

    test('OPEN → CLOSED throws InvalidTransitionError', () => {
      const state = createState(STATES.OPEN);
      expect(() => state.transition(STATES.CLOSED)).toThrow(InvalidTransitionError);
    });

    test('CLOSED → OPEN throws InvalidTransitionError', () => {
      const state = createState(STATES.CLOSED);
      expect(() => state.transition(STATES.OPEN)).toThrow(InvalidTransitionError);
    });

    test('CLOSED → INVESTIGATING throws InvalidTransitionError', () => {
      const state = createState(STATES.CLOSED);
      expect(() => state.transition(STATES.INVESTIGATING)).toThrow(InvalidTransitionError);
    });
  });

  describe('CLOSED transition requires RCA', () => {
    test('RESOLVED → CLOSED without RCA throws RCARequiredError', () => {
      const state = createState(STATES.RESOLVED);
      expect(() => state.transition(STATES.CLOSED, {})).toThrow(RCARequiredError);
    });

    test('RESOLVED → CLOSED with null RCA throws RCARequiredError', () => {
      const state = createState(STATES.RESOLVED);
      expect(() => state.transition(STATES.CLOSED, { rca: null })).toThrow(RCARequiredError);
    });

    test('RESOLVED → CLOSED with incomplete RCA throws RCARequiredError', () => {
      const state = createState(STATES.RESOLVED);
      const incompleteRca = {
        incident_start: '2024-01-01T10:00:00Z',
        incident_end: '2024-01-01T12:00:00Z',
        root_cause_category: 'INFRASTRUCTURE',
        // fix_applied and prevention_steps missing
      };
      expect(() => state.transition(STATES.CLOSED, { rca: incompleteRca })).toThrow(RCARequiredError);
    });

    test('RCA with end before start throws RCARequiredError', () => {
      const state = createState(STATES.RESOLVED);
      const rca = {
        incident_start: '2024-01-01T12:00:00Z',
        incident_end: '2024-01-01T10:00:00Z', // before start!
        root_cause_category: 'INFRASTRUCTURE',
        fix_applied: 'Fixed the issue properly',
        prevention_steps: 'Added alerts to prevent recurrence',
      };
      expect(() => state.transition(STATES.CLOSED, { rca })).toThrow(RCARequiredError);
    });
  });
});

describe('validateRCA', () => {
  const validRCA = {
    incident_start: '2024-01-01T10:00:00Z',
    incident_end: '2024-01-01T12:00:00Z',
    root_cause_category: 'DATABASE',
    fix_applied: 'Connection pool was exhausted; increased max connections',
    prevention_steps: 'Added monitoring + auto-scaling for connection pool',
  };

  test('passes for valid RCA', () => {
    expect(() => validateRCA(validRCA)).not.toThrow();
  });

  test('throws for undefined RCA', () => {
    expect(() => validateRCA(undefined)).toThrow(RCARequiredError);
  });

  test('throws for each missing required field', () => {
    const requiredFields = ['incident_start', 'incident_end', 'root_cause_category', 'fix_applied', 'prevention_steps'];
    for (const field of requiredFields) {
      const rca = { ...validRCA, [field]: '' };
      expect(() => validateRCA(rca)).toThrow(RCARequiredError);
    }
  });

  test('error message lists missing fields', () => {
    const rca = { ...validRCA, fix_applied: '', prevention_steps: '' };
    try {
      validateRCA(rca);
      fail('should have thrown');
    } catch (err) {
      expect(err.message).toContain('fix_applied');
      expect(err.message).toContain('prevention_steps');
    }
  });
});
