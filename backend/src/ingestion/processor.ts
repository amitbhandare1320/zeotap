import { v4 as uuidv4 } from 'uuid';
import { Signal, WorkItem } from '../types';
import { SignalBuffer } from './signalBuffer';
import { checkDebounce } from '../storage/redis';
import { insertSignals, linkSignalsToWorkItem } from '../storage/mongodb';
import { upsertWorkItem, getWorkItemById } from '../storage/postgres';
import { cacheWorkItem } from '../storage/redis';
import { getAlertStrategy } from '../alerts/alertStrategy';
import { logger } from '../observability/logger';
import { broadcastWorkItemUpdate } from '../api/websocket';

// In-memory map: componentId -> workItemId (for quick debounce lookup)
const activeWorkItems = new Map<string, { workItemId: string; since: Date }>();

async function processSignalBatch(signals: Signal[]): Promise<void> {
  // 1. Persist all raw signals to MongoDB (data lake / audit log)
  await insertSignals(signals).catch((err) =>
    logger.error('MongoDB insert failed', { err: err.message })
  );

  // 2. Debounce: group signals by componentId
  const byComponent = new Map<string, Signal[]>();
  for (const sig of signals) {
    if (!byComponent.has(sig.componentId)) byComponent.set(sig.componentId, []);
    byComponent.get(sig.componentId)!.push(sig);
  }

  for (const [componentId, compSignals] of byComponent) {
    const first = compSignals[0];
    const isNew = await checkDebounce(componentId);

    if (isNew) {
      // Create new work item
      const strategy = getAlertStrategy(first.componentType);
      const severity = strategy.getSeverity(first.componentType);
      const workItemId = uuidv4();
      const since = first.timestamp;

      const workItem: WorkItem = {
        id: workItemId,
        componentId,
        componentType: first.componentType,
        severity,
        status: 'OPEN',
        signalCount: compSignals.length,
        title: `${first.componentType} failure on ${componentId}`,
        createdAt: since,
        updatedAt: since,
      };

      activeWorkItems.set(componentId, { workItemId, since });

      // Persist with retry
      await retryWithBackoff(() => upsertWorkItem(workItem), 3);
      await retryWithBackoff(
        () => linkSignalsToWorkItem(componentId, workItemId, since),
        3
      );
      await cacheWorkItem(workItem).catch(() => {});

      strategy.notify(componentId, severity, first.message);
      broadcastWorkItemUpdate(workItem);
    } else {
      // Existing work item — increment signal count
      const entry = activeWorkItems.get(componentId);
      if (entry) {
        await linkSignalsToWorkItem(componentId, entry.workItemId, entry.since).catch(() => {});
        // Update signal count in PG
        const existing = await getWorkItemById(entry.workItemId);
        if (existing) {
          existing.signalCount += compSignals.length;
          existing.updatedAt = new Date();
          await retryWithBackoff(() => upsertWorkItem(existing), 3);
          await cacheWorkItem(existing).catch(() => {});
          broadcastWorkItemUpdate(existing);
        }
      }
    }
  }
}

async function retryWithBackoff<T>(fn: () => Promise<T>, attempts: number): Promise<T> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 100 * 2 ** i));
      logger.warn(`Retrying DB write (attempt ${i + 2}/${attempts})`);
    }
  }
  throw new Error('Retry exhausted');
}

export function createSignalProcessor(): SignalBuffer {
  return new SignalBuffer(processSignalBatch);
}

export function evictActiveWorkItem(componentId: string): void {
  activeWorkItems.delete(componentId);
}
