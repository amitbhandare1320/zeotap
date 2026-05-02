const { SignalBuffer } = require('./buffer');
const { Debouncer } = require('./debouncer');
const { getMongoDb } = require('../storage/connections');
const { createWorkItem, updateSignalCount } = require('../workflow/workItemService');
const { recordMetric } = require('../observability/metrics');
const logger = require('../observability/logger');

const BATCH_SIZE = 500;
const PROCESS_INTERVAL_MS = 50; // drain every 50ms → up to 10,000/s throughput

let buffer;
let debouncer;
let processorInterval;

// Tracks component_id → workItemId for linking signals
const componentToWorkItem = new Map();
// Tracks pending signals waiting for a work item to be created
const pendingByComponent = new Map();

async function startSignalProcessor() {
  buffer = new SignalBuffer(200000); // 200k capacity buffer
  debouncer = new Debouncer(
    parseInt(process.env.DEBOUNCE_WINDOW_MS) || 10000,
    parseInt(process.env.DEBOUNCE_THRESHOLD) || 100
  );

  debouncer.onFlush = async (componentId, signals, workItemId) => {
    // Window expired — flush any remaining unlinked signals to Mongo
    const unlinked = signals.filter(s => !s.work_item_id);
    if (unlinked.length > 0 && workItemId) {
      await persistSignals(unlinked.map(s => ({ ...s, work_item_id: workItemId })));
    }
  };

  processorInterval = setInterval(drainAndProcess, PROCESS_INTERVAL_MS);
  logger.info(`Signal processor started (buffer cap: 200k, drain interval: ${PROCESS_INTERVAL_MS}ms)`);
}

/**
 * Called by the HTTP handler — non-blocking push to in-memory buffer.
 */
function ingestSignal(signal) {
  const enriched = {
    ...signal,
    received_at: new Date(),
    id: signal.id || require('uuid').v4(),
  };
  const accepted = buffer.push(enriched);
  if (!accepted) {
    recordMetric('signals_dropped', 1);
    return false;
  }
  recordMetric('signals_ingested', 1);
  return true;
}

/**
 * Background drain loop — runs every 50ms.
 */
async function drainAndProcess() {
  const signals = buffer.drain(BATCH_SIZE);
  if (!signals.length) return;

  recordMetric('signals_processed', signals.length);

  const toMongoBatch = [];
  const workItemCreationQueue = new Map(); // componentId → signals[]

  for (const signal of signals) {
    const result = debouncer.add(signal);

    if (result.createWorkItem) {
      // Batch up work item creations by component
      if (!workItemCreationQueue.has(signal.component_id)) {
        workItemCreationQueue.set(signal.component_id, result.signals);
      }
    } else if (result.workItemId) {
      // Directly link to existing work item
      toMongoBatch.push({ ...signal, work_item_id: result.workItemId });
    }
    // else: signal is buffered in debouncer window, will be linked on WI creation
  }

  // Create work items for new components
  for (const [componentId, compSignals] of workItemCreationQueue) {
    try {
      const existing = componentToWorkItem.get(componentId);
      if (existing) {
        // Work item already exists — just link
        const linked = compSignals.map(s => ({ ...s, work_item_id: existing }));
        toMongoBatch.push(...linked);
        await updateSignalCount(existing, compSignals.length);
        debouncer.setWorkItemId(componentId, existing);
      } else {
        const wi = await createWorkItemWithRetry(componentId, compSignals);
        componentToWorkItem.set(componentId, wi.id);
        debouncer.setWorkItemId(componentId, wi.id);

        // Now link all pending signals for this component
        const pending = debouncer.getPendingSignals(componentId);
        const linked = [...compSignals, ...pending].map(s => ({ ...s, work_item_id: wi.id }));
        toMongoBatch.push(...linked);
      }
    } catch (err) {
      logger.error(`Failed to create/link work item for ${componentId}:`, err.message);
    }
  }

  // Batch write to MongoDB (data lake)
  if (toMongoBatch.length > 0) {
    await persistSignalsWithRetry(toMongoBatch);
  }
}

/**
 * Persist raw signals to MongoDB (data lake) with retry.
 */
async function persistSignalsWithRetry(signals, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await persistSignals(signals);
      return;
    } catch (err) {
      if (attempt === retries) {
        logger.error(`MongoDB write failed after ${retries} retries:`, err.message);
        recordMetric('mongo_write_errors', 1);
      } else {
        await sleep(100 * attempt);
      }
    }
  }
}

async function persistSignals(signals) {
  const mongo = getMongoDb();
  await mongo.collection('raw_signals').insertMany(signals, { ordered: false });
}

async function createWorkItemWithRetry(componentId, signals, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await createWorkItem(componentId, signals);
    } catch (err) {
      if (attempt === retries) throw err;
      await sleep(200 * attempt);
    }
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function getBufferStats() {
  return {
    buffer: buffer ? buffer.getStats() : {},
    debouncer: debouncer ? debouncer.getStats() : {},
  };
}

module.exports = { startSignalProcessor, ingestSignal, getBufferStats };
