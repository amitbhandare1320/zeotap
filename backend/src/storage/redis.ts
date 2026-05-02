import Redis from 'ioredis';
import { DashboardState, WorkItem } from '../types';
import { logger } from '../observability/logger';

let redis: Redis;

export function getRedis(): Redis {
  if (!redis) {
    redis = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      password: process.env.REDIS_PASSWORD || undefined,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 100, 3000),
      maxRetriesPerRequest: 3,
    });
    redis.on('error', (err) => logger.error('Redis error', { err: err.message }));
    redis.on('connect', () => logger.info('Redis connected'));
  }
  return redis;
}

const DASHBOARD_KEY = 'ims:dashboard';
const DEBOUNCE_PREFIX = 'ims:debounce:';
const WORKITEM_PREFIX = 'ims:wi:';

export async function getDashboardState(): Promise<DashboardState | null> {
  const raw = await getRedis().get(DASHBOARD_KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function setDashboardState(state: DashboardState): Promise<void> {
  await getRedis().setex(DASHBOARD_KEY, 30, JSON.stringify(state));
}

export async function cacheWorkItem(item: WorkItem): Promise<void> {
  await getRedis().setex(`${WORKITEM_PREFIX}${item.id}`, 300, JSON.stringify(item));
}

export async function getCachedWorkItem(id: string): Promise<WorkItem | null> {
  const raw = await getRedis().get(`${WORKITEM_PREFIX}${id}`);
  return raw ? JSON.parse(raw) : null;
}

export async function invalidateWorkItemCache(id: string): Promise<void> {
  await getRedis().del(`${WORKITEM_PREFIX}${id}`);
}

// Debounce: returns true if a new work item should be created
export async function checkDebounce(componentId: string): Promise<boolean> {
  const key = `${DEBOUNCE_PREFIX}${componentId}`;
  // SETNX with 10s TTL — first call wins
  const result = await getRedis().set(key, '1', 'EX', 10, 'NX');
  return result === 'OK'; // true = first signal in window, create work item
}

export async function incrSignalCounter(): Promise<void> {
  const key = `ims:signals:${Math.floor(Date.now() / 5000)}`; // 5s bucket
  await getRedis().incr(key);
  await getRedis().expire(key, 30);
}

export async function getSignalsPerSec(): Promise<number> {
  const bucket = Math.floor(Date.now() / 5000);
  const keys = [`ims:signals:${bucket}`, `ims:signals:${bucket - 1}`];
  const values = await getRedis().mget(...keys);
  const total = values.reduce((acc, v) => acc + (v ? parseInt(v) : 0), 0);
  return total / 10; // 2 buckets of 5s = 10s window
}
