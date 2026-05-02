import { ComponentType, SignalSeverity } from '../types';
import { logger } from '../observability/logger';

export interface AlertStrategy {
  getSeverity(componentType: ComponentType): SignalSeverity;
  getChannel(): string;
  notify(componentId: string, severity: SignalSeverity, message: string): void;
}

export class CriticalDatabaseAlertStrategy implements AlertStrategy {
  getSeverity(_: ComponentType): SignalSeverity { return 'P0'; }
  getChannel(): string { return 'PAGERDUTY'; }
  notify(componentId: string, severity: SignalSeverity, message: string): void {
    logger.warn(`[${severity}][PAGERDUTY] CRITICAL DB ALERT: ${componentId} — ${message}`);
  }
}

export class CacheAlertStrategy implements AlertStrategy {
  getSeverity(_: ComponentType): SignalSeverity { return 'P2'; }
  getChannel(): string { return 'SLACK'; }
  notify(componentId: string, severity: SignalSeverity, message: string): void {
    logger.info(`[${severity}][SLACK] Cache degraded: ${componentId} — ${message}`);
  }
}

export class APIAlertStrategy implements AlertStrategy {
  getSeverity(_: ComponentType): SignalSeverity { return 'P1'; }
  getChannel(): string { return 'EMAIL+SLACK'; }
  notify(componentId: string, severity: SignalSeverity, message: string): void {
    logger.warn(`[${severity}][EMAIL+SLACK] API failure: ${componentId} — ${message}`);
  }
}

export class QueueAlertStrategy implements AlertStrategy {
  getSeverity(_: ComponentType): SignalSeverity { return 'P1'; }
  getChannel(): string { return 'SLACK'; }
  notify(componentId: string, severity: SignalSeverity, message: string): void {
    logger.warn(`[${severity}][SLACK] Queue issue: ${componentId} — ${message}`);
  }
}

export class DefaultAlertStrategy implements AlertStrategy {
  getSeverity(_: ComponentType): SignalSeverity { return 'P3'; }
  getChannel(): string { return 'LOG'; }
  notify(componentId: string, severity: SignalSeverity, message: string): void {
    logger.info(`[${severity}][LOG] Component alert: ${componentId} — ${message}`);
  }
}

const strategyMap: Partial<Record<ComponentType, AlertStrategy>> = {
  RDBMS: new CriticalDatabaseAlertStrategy(),
  NOSQL: new APIAlertStrategy(),
  CACHE: new CacheAlertStrategy(),
  API: new APIAlertStrategy(),
  MCP_HOST: new CriticalDatabaseAlertStrategy(),
  ASYNC_QUEUE: new QueueAlertStrategy(),
};

export function getAlertStrategy(componentType: ComponentType): AlertStrategy {
  return strategyMap[componentType] ?? new DefaultAlertStrategy();
}
