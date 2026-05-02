/**
 * Alerting Strategy Pattern
 * Each component type maps to a different alert strategy with its own
 * severity, escalation rules, and notification channels.
 */

const SEVERITY = { P0: 'P0', P1: 'P1', P2: 'P2', P3: 'P3' };

// ─── Strategy Interface ────────────────────────────────────────────────────────
class AlertStrategy {
  getSeverity(signal) { throw new Error('Not implemented'); }
  getEscalationPolicy(signal) { throw new Error('Not implemented'); }
  getNotificationChannels(signal) { throw new Error('Not implemented'); }
}

// ─── Concrete Strategies ───────────────────────────────────────────────────────
class RDBMSAlertStrategy extends AlertStrategy {
  getSeverity() { return SEVERITY.P0; }
  getEscalationPolicy() { return { autoPage: true, escalateAfterMinutes: 5 }; }
  getNotificationChannels() { return ['pagerduty', 'slack-critical', 'email-oncall']; }
}

class APIAlertStrategy extends AlertStrategy {
  getSeverity(signal) {
    // P0 if error rate > 50%, P1 otherwise
    return (signal.error_rate > 0.5) ? SEVERITY.P0 : SEVERITY.P1;
  }
  getEscalationPolicy() { return { autoPage: true, escalateAfterMinutes: 10 }; }
  getNotificationChannels() { return ['pagerduty', 'slack-critical']; }
}

class CacheAlertStrategy extends AlertStrategy {
  getSeverity() { return SEVERITY.P2; }
  getEscalationPolicy() { return { autoPage: false, escalateAfterMinutes: 30 }; }
  getNotificationChannels() { return ['slack-alerts']; }
}

class QueueAlertStrategy extends AlertStrategy {
  getSeverity(signal) {
    return (signal.queue_depth > 10000) ? SEVERITY.P1 : SEVERITY.P2;
  }
  getEscalationPolicy() { return { autoPage: false, escalateAfterMinutes: 20 }; }
  getNotificationChannels() { return ['slack-alerts', 'email-team']; }
}

class MCPAlertStrategy extends AlertStrategy {
  getSeverity() { return SEVERITY.P1; }
  getEscalationPolicy() { return { autoPage: true, escalateAfterMinutes: 15 }; }
  getNotificationChannels() { return ['pagerduty', 'slack-critical']; }
}

class NoSQLAlertStrategy extends AlertStrategy {
  getSeverity() { return SEVERITY.P1; }
  getEscalationPolicy() { return { autoPage: false, escalateAfterMinutes: 20 }; }
  getNotificationChannels() { return ['slack-alerts']; }
}

class DefaultAlertStrategy extends AlertStrategy {
  getSeverity() { return SEVERITY.P3; }
  getEscalationPolicy() { return { autoPage: false, escalateAfterMinutes: 60 }; }
  getNotificationChannels() { return ['slack-general']; }
}

// ─── Strategy Context / Factory ────────────────────────────────────────────────
const COMPONENT_STRATEGY_MAP = {
  RDBMS: RDBMSAlertStrategy,
  POSTGRES: RDBMSAlertStrategy,
  MYSQL: RDBMSAlertStrategy,
  API: APIAlertStrategy,
  REST_API: APIAlertStrategy,
  CACHE: CacheAlertStrategy,
  REDIS: CacheAlertStrategy,
  CACHE_CLUSTER: CacheAlertStrategy,
  QUEUE: QueueAlertStrategy,
  KAFKA: QueueAlertStrategy,
  RABBITMQ: QueueAlertStrategy,
  MCP: MCPAlertStrategy,
  MCP_HOST: MCPAlertStrategy,
  NOSQL: NoSQLAlertStrategy,
  MONGODB: NoSQLAlertStrategy,
};

function getAlertStrategy(componentId) {
  // Extract component type from IDs like "CACHE_CLUSTER_01" → "CACHE_CLUSTER"
  const normalized = componentId.toUpperCase();
  for (const [key, StrategyClass] of Object.entries(COMPONENT_STRATEGY_MAP)) {
    if (normalized.includes(key)) return new StrategyClass();
  }
  return new DefaultAlertStrategy();
}

module.exports = { getAlertStrategy, SEVERITY };
