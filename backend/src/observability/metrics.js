const redis = require('../storage/redis');
const signalProcessor = require('../ingestion/signalProcessor');
const logger = require('../logger');
const config = require('../config');

let metricsTimer;

function startMetricsReporter() {
  metricsTimer = setInterval(async () => {
    try {
      const throughput5s = await redis.getThroughputLastN(5).catch(() => 0);
      const stats = signalProcessor.getStats();
      const sps = Math.round(throughput5s / 5);

      logger.info('📊 THROUGHPUT METRICS', {
        signalsPerSec: sps,
        throughputLast5s: throughput5s,
        bufferFill: `${stats.bufferSize}/${stats.bufferCapacity} (${(stats.fillRatio * 100).toFixed(1)}%)`,
        totalProcessed: stats.processedSignals,
        totalDropped: stats.droppedSignals,
      });

      // Warn if buffer is filling up
      if (stats.fillRatio > 0.8) {
        logger.warn('⚠️  BACKPRESSURE WARNING: Ring buffer > 80% full', { fillRatio: stats.fillRatio });
      }
    } catch (err) {
      logger.error('Metrics reporter error', { err: err.message });
    }
  }, config.metrics.intervalMs);

  logger.info(`Metrics reporter started (interval: ${config.metrics.intervalMs}ms)`);
}

function stopMetricsReporter() {
  if (metricsTimer) clearInterval(metricsTimer);
}

module.exports = { startMetricsReporter, stopMetricsReporter };
