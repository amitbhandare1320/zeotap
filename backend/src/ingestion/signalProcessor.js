const { v4: uuidv4 } = require('uuid');
const EventEmitter = require('events');
const { RingBuffer } = require('./ringBuffer');
const redis = require('../storage/redis');
const mongo = require('../storage/mongo');
const postgres = require('../storage/postgres');
const config = require('../config');
const logger = require('../logger');
const { getAlertStrategy } = require('../workflow/alertingStrategy');
const { WorkItemStateMachine } = require('../workflow/workItemState');

class SignalProcessor extends EventEmitter {
  constructor() {
    super();
    this.ringBuffer = new RingBuffer(config.ringBufferSize);
    this.isProcessing = false;
    this.droppedSignals = 0;
    this.processedSignals = 0;
    this.batchSize = 200;
    this.batchIntervalMs = 100;
    this._timer = null;
  }

  start() {
    this._timer = setInterval(() => this._processBatch(), this.batchIntervalMs);
    logger.info('SignalProcessor started', { batchSize: this.batchSize, batchIntervalMs: this.batchIntervalMs });
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
  }

  /**
   * Enqueue a raw signal. Returns true if accepted, false if backpressure triggered.
   */
  enqueue(signal) {
    const enriched = {
      ...signal,
      id: uuidv4(),
      receivedAt: new Date(),
    };
    const accepted = this.ringBuffer.push(enriched);
    if (!accepted) {
      this.droppedSignals++;
      logger.warn('RingBuffer full — signal dropped (backpressure)', { componentId: signal.componentId });
    }
    return accepted;
  }

  async _processBatch() {
    if (this.isProcessing || this.ringBuffer.isEmpty) return;
    this.isProcessing = true;
    const batch = this.ringBuffer.popBatch(this.batchSize);
    try {
      await Promise.all(batch.map((s) => this._processSignal(s)));
      this.processedSignals += batch.length;
      await redis.incrementThroughput(batch.length);
    } catch (err) {
      logger.error('Batch processing error', { err: err.message });
    } finally {
      this.isProcessing = false;
    }
  }

  async _processSignal(signal) {
    // 1. Increment debounce counter for this component
    const count = await redis.incrDebounceCounter(signal.componentId);

    // 2. Find or create work item (debounce: only create if first in window)
    let workItemId = await redis.getWorkItemIdForComponent(signal.componentId);

    if (!workItemId) {
      workItemId = await this._createWorkItem(signal);
      await redis.setWorkItemIdForComponent(signal.componentId, workItemId);
    }

    // 3. Persist raw signal to MongoDB (data lake)
    await mongo.insertSignal({
      workItemId,
      componentId: signal.componentId,
      signalType: signal.signalType || 'ERROR',
      severity: signal.severity || 'P2',
      message: signal.message,
      metadata: signal.metadata || {},
      timestamp: signal.timestamp ? new Date(signal.timestamp) : new Date(),
      source: signal.source,
      rawPayload: signal,
    });

    // 4. Update signal count on work item (debounce: if same component, just increment)
    if (count > 1) {
      await postgres.query(
        'UPDATE work_items SET signal_count = signal_count + 1, updated_at = NOW() WHERE id = $1',
        [workItemId]
      );
    }

    // 5. Emit for real-time dashboard push
    this.emit('signal', { workItemId, signal, count });

    return workItemId;
  }

  async _createWorkItem(signal) {
    const id = uuidv4();
    const strategy = getAlertStrategy(signal.componentId, signal.severity);
    const alertInfo = strategy.getAlertInfo(signal);

    await postgres.query(
      `INSERT INTO work_items (id, component_id, severity, status, title, description, signal_count, created_at, updated_at)
       VALUES ($1, $2, $3, 'OPEN', $4, $5, 1, NOW(), NOW())`,
      [id, signal.componentId, alertInfo.severity, alertInfo.title, alertInfo.description]
    );

    // Fire alert (async, non-blocking)
    strategy.alert(signal).catch((err) =>
      logger.error('Alert dispatch error', { err: err.message })
    );

    logger.info('Work item created', { workItemId: id, componentId: signal.componentId, severity: alertInfo.severity });
    return id;
  }

  getStats() {
    return {
      bufferSize: this.ringBuffer.length,
      bufferCapacity: this.ringBuffer.capacity,
      fillRatio: this.ringBuffer.fillRatio,
      processedSignals: this.processedSignals,
      droppedSignals: this.droppedSignals,
    };
  }
}

module.exports = new SignalProcessor();
