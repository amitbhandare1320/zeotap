/**
 * Unit tests for RCA validation logic
 */

// Mock all storage dependencies
jest.mock('../src/storage/postgres', () => ({
  query: jest.fn(),
  transaction: jest.fn((fn) => fn({ query: jest.fn() })),
}));
jest.mock('../src/storage/redis', () => ({
  setDashboardState: jest.fn().mockResolvedValue(true),
  getDashboardState: jest.fn().mockResolvedValue(null),
}));

const postgres = require('../src/storage/postgres');
const { submitRca, getRcaForWorkItem } = require('../src/workflow/rcaService');

const validRca = {
  workItemId: '550e8400-e29b-41d4-a716-446655440000',
  incidentStart: '2024-01-15T10:00:00Z',
  incidentEnd: '2024-01-15T11:30:00Z',
  rootCauseCategory: 'INFRASTRUCTURE',
  fixApplied: 'Scaled up database connection pool from 20 to 100 connections',
  preventionSteps: 'Added connection pool monitoring alert and auto-scaling policy',
  submittedBy: 'test-engineer',
};

describe('RCA Validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    postgres.transaction.mockImplementation(async (fn) => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [{ id: validRca.workItemId, status: 'RESOLVED' }] }) // work item check
          .mockResolvedValueOnce({ rows: [] }) // duplicate RCA check
          .mockResolvedValueOnce({ rows: [] }), // insert
      };
      return fn(mockClient);
    });
  });

  test('accepts a fully valid RCA', async () => {
    const result = await submitRca(validRca);
    expect(result).toHaveProperty('workItemId', validRca.workItemId);
    expect(result).toHaveProperty('mttrSeconds');
    expect(result.mttrSeconds).toBe(5400); // 90 minutes
  });

  test('calculates MTTR correctly', async () => {
    const rca = {
      ...validRca,
      incidentStart: '2024-01-15T10:00:00Z',
      incidentEnd: '2024-01-15T10:30:00Z', // 30 min = 1800s
    };
    const result = await submitRca(rca);
    expect(result.mttrSeconds).toBe(1800);
  });

  test('rejects RCA with missing workItemId', async () => {
    const { workItemId, ...bad } = validRca;
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('rejects RCA with missing rootCauseCategory', async () => {
    const { rootCauseCategory, ...bad } = validRca;
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('rejects RCA with end before start', async () => {
    const bad = { ...validRca, incidentStart: '2024-01-15T12:00:00Z', incidentEnd: '2024-01-15T10:00:00Z' };
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('rejects RCA with too-short fixApplied', async () => {
    const bad = { ...validRca, fixApplied: 'short' };
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('rejects RCA with too-short preventionSteps', async () => {
    const bad = { ...validRca, preventionSteps: 'tbd' };
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('rejects invalid rootCauseCategory', async () => {
    const bad = { ...validRca, rootCauseCategory: 'INVALID_CATEGORY' };
    await expect(submitRca(bad)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });

  test('accepts all valid rootCauseCategory values', async () => {
    const categories = ['INFRASTRUCTURE', 'CODE_BUG', 'CONFIGURATION', 'DEPENDENCY', 'CAPACITY', 'SECURITY', 'HUMAN_ERROR', 'UNKNOWN'];
    for (const cat of categories) {
      postgres.transaction.mockImplementationOnce(async (fn) => {
        const mockClient = {
          query: jest.fn()
            .mockResolvedValueOnce({ rows: [{ id: validRca.workItemId, status: 'RESOLVED' }] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [] }),
        };
        return fn(mockClient);
      });
      const result = await submitRca({ ...validRca, rootCauseCategory: cat });
      expect(result).toHaveProperty('mttrSeconds');
    }
  });

  test('rejects RCA for already-closed work item', async () => {
    postgres.transaction.mockImplementationOnce(async (fn) => {
      const mockClient = {
        query: jest.fn().mockResolvedValueOnce({ rows: [{ id: validRca.workItemId, status: 'CLOSED' }] }),
      };
      return fn(mockClient);
    });
    await expect(submitRca(validRca)).rejects.toThrow('RCA_VALIDATION_FAILED');
  });
});

describe('WorkItem State Transitions', () => {
  const { WorkItemStateMachine, STATES } = require('../src/workflow/workItemState');

  beforeEach(() => jest.clearAllMocks());

  test('OPEN → INVESTIGATING is valid', async () => {
    postgres.query
      .mockResolvedValueOnce({ rows: [{ id: '1', status: 'OPEN' }] })
      .mockResolvedValueOnce({ rows: [{ id: '1', status: 'INVESTIGATING' }] });
    const result = await WorkItemStateMachine.transition('1', 'INVESTIGATING');
    expect(result.status).toBe('INVESTIGATING');
  });

  test('OPEN → CLOSED is invalid', async () => {
    postgres.query.mockResolvedValueOnce({ rows: [{ id: '1', status: 'OPEN' }] });
    await expect(WorkItemStateMachine.transition('1', 'CLOSED')).rejects.toThrow();
  });

  test('RESOLVED → CLOSED blocked without RCA', async () => {
    postgres.query
      .mockResolvedValueOnce({ rows: [{ id: '1', status: 'RESOLVED' }] })
      .mockResolvedValueOnce({ rows: [] }); // no RCA
    await expect(WorkItemStateMachine.transition('1', 'CLOSED')).rejects.toThrow('TRANSITION_BLOCKED');
  });

  test('RESOLVED → CLOSED allowed with RCA', async () => {
    postgres.query
      .mockResolvedValueOnce({ rows: [{ id: '1', status: 'RESOLVED' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'rca-1' }] }) // RCA exists
      .mockResolvedValueOnce({ rows: [{ id: '1', status: 'CLOSED' }] });
    const result = await WorkItemStateMachine.transition('1', 'CLOSED');
    expect(result.status).toBe('CLOSED');
  });

  test('CLOSED → any state is invalid', async () => {
    postgres.query.mockResolvedValueOnce({ rows: [{ id: '1', status: 'CLOSED' }] });
    await expect(WorkItemStateMachine.transition('1', 'OPEN')).rejects.toThrow('TRANSITION_BLOCKED');
  });
});

describe('Ring Buffer', () => {
  const { RingBuffer } = require('../src/ingestion/ringBuffer');

  test('accepts items up to capacity', () => {
    const buf = new RingBuffer(3);
    expect(buf.push('a')).toBe(true);
    expect(buf.push('b')).toBe(true);
    expect(buf.push('c')).toBe(true);
    expect(buf.push('d')).toBe(false); // full
  });

  test('pops items in FIFO order', () => {
    const buf = new RingBuffer(3);
    buf.push('a'); buf.push('b'); buf.push('c');
    expect(buf.pop()).toBe('a');
    expect(buf.pop()).toBe('b');
    expect(buf.pop()).toBe('c');
    expect(buf.pop()).toBeNull();
  });

  test('popBatch returns correct number', () => {
    const buf = new RingBuffer(10);
    for (let i = 0; i < 7; i++) buf.push(i);
    const batch = buf.popBatch(5);
    expect(batch).toHaveLength(5);
    expect(buf.length).toBe(2);
  });

  test('wraps around correctly (circular)', () => {
    const buf = new RingBuffer(3);
    buf.push('a'); buf.push('b'); buf.push('c');
    buf.pop(); // remove 'a'
    buf.push('d'); // should wrap around
    expect(buf.pop()).toBe('b');
    expect(buf.pop()).toBe('c');
    expect(buf.pop()).toBe('d');
  });

  test('fillRatio is accurate', () => {
    const buf = new RingBuffer(4);
    buf.push('a'); buf.push('b');
    expect(buf.fillRatio).toBe(0.5);
  });
});
