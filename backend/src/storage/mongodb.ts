import { MongoClient, Db, Collection } from 'mongodb';
import { Signal } from '../types';
import { logger } from '../observability/logger';

let client: MongoClient;
let db: Db;
let signalsCol: Collection<Signal>;

export async function initMongo(): Promise<void> {
  client = new MongoClient(process.env.MONGO_URI || 'mongodb://localhost:27017/ims', {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
  });
  await client.connect();
  db = client.db(process.env.MONGO_DB || 'ims');
  signalsCol = db.collection<Signal>('signals');
  await signalsCol.createIndex({ componentId: 1, timestamp: -1 });
  await signalsCol.createIndex({ workItemId: 1 });
  await signalsCol.createIndex({ timestamp: -1 });
  logger.info('MongoDB initialized');
}

export async function insertSignals(signals: Signal[]): Promise<void> {
  if (signals.length === 0) return;
  await signalsCol.insertMany(signals, { ordered: false });
}

export async function linkSignalsToWorkItem(componentId: string, workItemId: string, since: Date): Promise<void> {
  await signalsCol.updateMany(
    { componentId, workItemId: { $exists: false }, timestamp: { $gte: since } },
    { $set: { workItemId } }
  );
}

export async function getSignalsByWorkItem(workItemId: string, limit = 50): Promise<Signal[]> {
  return signalsCol
    .find({ workItemId })
    .sort({ timestamp: -1 })
    .limit(limit)
    .toArray();
}

export async function getSignalStats(): Promise<{ total: number; lastHour: number }> {
  const oneHourAgo = new Date(Date.now() - 3600_000);
  const [total, lastHour] = await Promise.all([
    signalsCol.countDocuments(),
    signalsCol.countDocuments({ timestamp: { $gte: oneHourAgo } }),
  ]);
  return { total, lastHour };
}

export function getMongoClient(): MongoClient { return client; }
