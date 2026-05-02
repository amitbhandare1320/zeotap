/**
 * STRATEGY PATTERN — Alerting
 * Different component types use different alert severities and notification channels.
 */

// Component type detection
const COMPONENT_SEVERITY_MAP = {
  RDBMS: 'P0',
  DB: 'P0',
  POSTGRES: 'P0',
  MYSQL: 'P0',
  API: 'P1',
  SERVICE: 'P1',
  MCP: 'P1',
  QUEUE: 'P1',
  KAFKA: 'P1',
  CACHE: 'P2',
  REDIS: 'P2',
  NOSQL: 'P2',
  MONGO: 'P2',
};

class BaseAlertStrategy {
  constructor(severity) {
    this.severity = severity;
  }
  getAlertInfo(signal) {
    return {
      severity: this.severity,
      title: `[${this.severity}] ${signal.componentId} — ${signal.signalType || 'INCIDENT'}`,
      description: signal.message || `Automated alert for ${signal.componentId}`,
    };
  }
  async alert(signal) { /* Override in real impl to send PagerDuty/Slack/etc */ }
}

class P0DatabaseAlertStrategy extends BaseAlertStrategy {
  constructor() { super('P0'); }
  async alert(signal) {
    // In production: wake on-call, send PagerDuty P0
    console.error(`🚨 P0 CRITICAL: Database incident — ${signal.componentId}: ${signal.message}`);
  }
}

class P1ServiceAlertStrategy extends BaseAlertStrategy {
  constructor() { super('P1'); }
  async alert(signal) {
    console.warn(`⚠️  P1 HIGH: Service incident — ${signal.componentId}: ${signal.message}`);
  }
}

class P2CacheAlertStrategy extends BaseAlertStrategy {
  constructor() { super('P2'); }
  async alert(signal) {
    console.info(`ℹ️  P2 MEDIUM: Cache incident — ${signal.componentId}: ${signal.message}`);
  }
}

class P3DefaultAlertStrategy extends BaseAlertStrategy {
  constructor() { super('P3'); }
  async alert(signal) {
    console.log(`📋 P3 LOW: Incident — ${signal.componentId}: ${signal.message}`);
  }
}

function getAlertStrategy(componentId, fallbackSeverity) {
  const upperComponent = (componentId || '').toUpperCase();
  let severity = fallbackSeverity;

  for (const [keyword, sev] of Object.entries(COMPONENT_SEVERITY_MAP)) {
    if (upperComponent.includes(keyword)) {
      severity = sev;
      break;
    }
  }

  switch (severity) {
    case 'P0': return new P0DatabaseAlertStrategy();
    case 'P1': return new P1ServiceAlertStrategy();
    case 'P2': return new P2CacheAlertStrategy();
    default: return new P3DefaultAlertStrategy();
  }
}

module.exports = { getAlertStrategy };
