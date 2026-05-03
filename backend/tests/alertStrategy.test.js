const { getAlertStrategy, SEVERITY } = require('../src/workflow/alertingStrategy');

describe('Alert Strategy Pattern', () => {
  test('RDBMS components get P0 severity', () => {
    const strategy = getAlertStrategy('POSTGRES_PRIMARY');
    expect(strategy.getSeverity({})).toBe(SEVERITY.P0);
  });

  test('CACHE_CLUSTER components get P2 severity', () => {
    const strategy = getAlertStrategy('CACHE_CLUSTER_01');
    expect(strategy.getSeverity({})).toBe(SEVERITY.P2);
  });

  test('MCP_HOST components get P1 severity', () => {
    const strategy = getAlertStrategy('MCP_HOST_01');
    expect(strategy.getSeverity({})).toBe(SEVERITY.P1);
  });

  test('API with high error rate gets P0', () => {
    const strategy = getAlertStrategy('REST_API_GATEWAY');
    expect(strategy.getSeverity({ error_rate: 0.8 })).toBe(SEVERITY.P0);
  });

  test('API with low error rate gets P1', () => {
    const strategy = getAlertStrategy('REST_API_GATEWAY');
    expect(strategy.getSeverity({ error_rate: 0.2 })).toBe(SEVERITY.P1);
  });

  test('Unknown component defaults to P3', () => {
    const strategy = getAlertStrategy('UNKNOWN_COMPONENT_XYZ');
    expect(strategy.getSeverity({})).toBe(SEVERITY.P3);
  });

  test('RDBMS strategy provides notification channels', () => {
    const strategy = getAlertStrategy('RDBMS_REPLICA_01');
    const channels = strategy.getNotificationChannels({});
    expect(channels).toContain('pagerduty');
    expect(channels.length).toBeGreaterThan(0);
  });
});
