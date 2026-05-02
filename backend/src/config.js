require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT) || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',

  postgres: {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT) || 5432,
    database: process.env.POSTGRES_DB || 'ims_db',
    user: process.env.POSTGRES_USER || 'ims_user',
    password: process.env.POSTGRES_PASSWORD || 'ims_pass',
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  },

  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/ims_signals',
    options: { maxPoolSize: 20, serverSelectionTimeoutMS: 5000 },
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    retryStrategy: (times) => Math.min(times * 50, 2000),
  },

  debounce: {
    windowMs: parseInt(process.env.DEBOUNCE_WINDOW_MS) || 10000,
    threshold: parseInt(process.env.DEBOUNCE_THRESHOLD) || 100,
  },

  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX) || 5000,
  },

  metrics: {
    intervalMs: parseInt(process.env.METRICS_INTERVAL_MS) || 5000,
  },

  // In-memory ring buffer size for burst absorption
  ringBufferSize: parseInt(process.env.RING_BUFFER_SIZE) || 50000,
};
