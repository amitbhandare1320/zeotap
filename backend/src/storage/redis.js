const Redis = require('ioredis');
const config = require('../config');
const logger = require('../logger');

let client;

function getClient() {
  if (!client) {
    client = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      retryStrategy: config.redis.retryStrategy,
      enableReadyCheck: true,
      maxRetriesPerRequest: 3,
      lazyConnect: false,
    });
    client.on('error', (err) => logger.error('Redis error', { err: err.message }));
    client.on('connect', () => logger.info('Redis connected'));
    client.on('reconnecting', () => logger.warn('Redis reconnecting...'));
  }
  return client;
}

// Dashboard state cache
async function setDashboardState(state) {
  const r = getClient();
  return r.setex('dashboard:state', 30, JSON.stringify(state));
}

async function getDashboardState() {
  const r = getClient();
  const data = await r.get('dashboard:state');
  return data ? JSON.parse(data) : null;
}

// Debounce window tracking
async function incrDebounceCounter(componentId) {
  const r = getClient();
  const key = `debounce:${componentId}`;
  const pipe = r.pipeline();
  pipe.incr(key);
  pipe.pexpire(key, config.debounce.windowMs);
  const results = await pipe.exec();
  return results[0][1]; // current count
}

async function getDebounceCounter(componentId) {
  const r = getClient();
  const val = await r.get(`debounce:${componentId}`);
  return parseInt(val) || 0;
}

async function getWorkItemIdForComponent(componentId) {
  const r = getClient();
  return r.get(`component:workitem:${componentId}`);
}

async function setWorkItemIdForComponent(componentId, workItemId) {
  const r = getClient();
  return r.setex(`component:workitem:${componentId}`, Math.ceil(config.debounce.windowMs / 1000) + 5, workItemId);
}

async function deleteComponentMapping(componentId) {
  const r = getClient();
  return r.del(`component:workitem:${componentId}`, `debounce:${componentId}`);
}

// Throughput metrics
async function incrementThroughput(count = 1) {
  const r = getClient();
  const key = `metrics:signals:${Math.floor(Date.now() / 1000)}`;
  const pipe = r.pipeline();
  pipe.incrby(key, count);
  pipe.expire(key, 60);
  return pipe.exec();
}

async function getThroughputLastN(seconds = 5) {
  const r = getClient();
  const now = Math.floor(Date.now() / 1000);
  const keys = [];
  for (let i = 0; i < seconds; i++) keys.push(`metrics:signals:${now - i}`);
  const values = await r.mget(...keys);
  return values.reduce((sum, v) => sum + (parseInt(v) || 0), 0);
}

async function healthCheck() {
  try {
    const r = getClient();
    await r.ping();
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  getClient, setDashboardState, getDashboardState,
  incrDebounceCounter, getDebounceCounter,
  getWorkItemIdForComponent, setWorkItemIdForComponent, deleteComponentMapping,
  incrementThroughput, getThroughputLastN,
  healthCheck,
};
