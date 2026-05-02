const mongoose = require('mongoose');
const config = require('../config');
const logger = require('../logger');

const SignalSchema = new mongoose.Schema({
  workItemId: { type: String, index: true },
  componentId: { type: String, required: true, index: true },
  signalType: { type: String, enum: ['ERROR', 'LATENCY_SPIKE', 'TIMEOUT', 'CRASH', 'DEGRADED'], required: true },
  severity: { type: String, enum: ['P0', 'P1', 'P2', 'P3'], required: true },
  message: { type: String, required: true },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now, index: true },
  source: { type: String },
  rawPayload: { type: mongoose.Schema.Types.Mixed },
}, {
  timeseries: undefined, // Regular collection for flexibility
  capped: false,
});

// TTL index: keep raw signals for 30 days
SignalSchema.index({ timestamp: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

const Signal = mongoose.model('Signal', SignalSchema);

async function initialize() {
  logger.info('Connecting to MongoDB...');
  await mongoose.connect(config.mongo.uri, config.mongo.options);
  logger.info('MongoDB connected');
}

async function insertSignal(signalData) {
  const signal = new Signal(signalData);
  return signal.save();
}

async function bulkInsertSignals(signalsData) {
  return Signal.insertMany(signalsData, { ordered: false });
}

async function getSignalsForWorkItem(workItemId, limit = 100) {
  return Signal.find({ workItemId })
    .sort({ timestamp: -1 })
    .limit(limit)
    .lean();
}

async function countSignalsByComponent(componentId, since) {
  return Signal.countDocuments({
    componentId,
    timestamp: { $gte: since },
  });
}

async function healthCheck() {
  try {
    return mongoose.connection.readyState === 1;
  } catch {
    return false;
  }
}

module.exports = { initialize, insertSignal, bulkInsertSignals, getSignalsForWorkItem, countSignalsByComponent, healthCheck };
