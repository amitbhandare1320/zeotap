/**
 * STRATEGY PATTERN — Alerting
 * Different component types use different alert severities and notification channels.
 * Each strategy exposes: getSeverity(signal), getNotificationChannels(signal), alert(signal)
 */

const SEVERITY = { P0: 'P0', P1: 'P1', P2: 'P2', P3: 'P3' };

// ── Base Strategy ──────────────────────────────────────────────────────────────
class AlertStrategy {
  getSeverity(_signal) { return SEVERITY.P3; }
  getNotificationChannels(_signal) { return ['slack']; }
  getAlertInfo(signal) {
    const sev = this.getSeverity(signal);
    return {
      severity: sev,
      title: `[${sev}] ${signal.componentId} — ${signal.signalType || 'INCIDENT'}`,
      description: signal.message || `Automated alert for ${signal.componentId}`,
    };
  }
  async alert(signal) {
    const sev = this.getSeverity(signal);
    console.log(`[${sev}] Alert: ${signal.componentId} — ${signal.message}`);
  }
}

// ── P0 — Database / RDBMS ─────────────────────────────────────────────────────
class DatabaseAlertStrategy extends AlertStrategy {
  getSeverity(_signal) { return SEVERITY.P0; }
  getNotificationChannels(_signal) { return ['pagerduty', 'slack', 'email']; }
  async alert(signal) {
    console.error(`🚨 P0 CRITICAL: Database incident — ${signal.componentId}: ${signal.message}`);
  }
}

// ── P1 — Services / MCP / Queues ──────────────────────────────────────────────
class ServiceAlertStrategy extends AlertStrategy {
  getSeverity(_signal) { return SEVERITY.P1; }
  getNotificationChannels(_signal) { return ['pagerduty', 'slack']; }
  async alert(signal) {
    console.warn(`⚠️  P1 HIGH: Service incident — ${signal.componentId}: ${signal.message}`);
  }
}

// ── P2 — Cache ────────────────────────────────────────────────────────────────
class CacheAlertStrategy extends AlertStrategy {
  getSeverity(_signal) { return SEVERITY.P2; }
  getNotificationChannels(_signal) { return ['slack']; }
  async alert(signal) {
    console.info(`ℹ️  P2 MEDIUM: Cache incident — ${signal.componentId}: ${signal.message}`);
  }
}

// ── API — dynamic severity based on error_rate ────────────────────────────────
class ApiAlertStrategy extends AlertStrategy {
  getSeverity(signal) {
    const errorRate = signal?.error_rate ?? signal?.metadata?.error_rate ?? 0;
    return errorRate >= 0.5 ? SEVERITY.P0 : SEVERITY.P1;
  }
  getNotificationChannels(signal) {
    return this.getSeverity(signal) === SEVERITY.P0
      ? ['pagerduty', 'slack']
      : ['slack'];
  }
}

// ── P3 — Default / Unknown ────────────────────────────────────────────────────
class DefaultAlertStrategy extends AlertStrategy {
  getSeverity(_signal) { return SEVERITY.P3; }
  getNotificationChannels(_signal) { return ['slack']; }
}

// ── Factory ───────────────────────────────────────────────────────────────────
const COMPONENT_STRATEGY_MAP = [
  { keywords: ['POSTGRES', 'MYSQL', 'RDBMS', 'DATABASE', 'DB_'],   Strategy: DatabaseAlertStrategy },
  { keywords: ['CACHE', 'REDIS', 'MEMCACHE'],                       Strategy: CacheAlertStrategy },
  { keywords: ['API', 'REST', 'GATEWAY', 'HTTP'],                   Strategy: ApiAlertStrategy },
  { keywords: ['MCP', 'SERVICE', 'KAFKA', 'QUEUE', 'TOPIC'],        Strategy: ServiceAlertStrategy },
];

function getAlertStrategy(componentId) {
  const upper = (componentId || '').toUpperCase();
  for (const { keywords, Strategy } of COMPONENT_STRATEGY_MAP) {
    if (keywords.some(k => upper.includes(k))) return new Strategy();
  }
  return new DefaultAlertStrategy();
}

module.exports = { getAlertStrategy, SEVERITY, AlertStrategy };
