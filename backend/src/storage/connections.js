const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const { createClient } = require('redis');
const logger = require('../observability/logger');

let pgPool = null;
let mongoClient = null;
let mongoDb = null;
let redisClient = null;

async function connectDatabases() {
  await connectPostgres();
  await connectMongo();
  await connectRedis();
}

async function connectPostgres() {
  pgPool = new Pool({
    host: process.env.PG_HOST || 'localhost',
    port: parseInt(process.env.PG_PORT) || 5432,
    user: process.env.PG_USER || 'ims_user',
    password: process.env.PG_PASSWORD || 'ims_password',
    database: process.env.PG_DATABASE || 'ims_db',
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  });

  // Test connection + initialize schema
  const client = await pgPool.connect();
  try {
    await initPostgresSchema(client);
    logger.info('✅ PostgreSQL connected');
  } finally {
    client.release();
  }
}

async function initPostgresSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS work_items (
      id UUID PRIMARY KEY,
      component_id VARCHAR(255) NOT NULL,
      severity VARCHAR(10) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      signal_count INTEGER DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ,
      closed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS rca_records (
      id UUID PRIMARY KEY,
      work_item_id UUID REFERENCES work_items(id) ON DELETE CASCADE,
      incident_start TIMESTAMPTZ NOT NULL,
      incident_end TIMESTAMPTZ NOT NULL,
      root_cause_category VARCHAR(100) NOT NULL,
      fix_applied TEXT NOT NULL,
      prevention_steps TEXT NOT NULL,
      mttr_minutes INTEGER,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_work_items_status ON work_items(status);
    CREATE INDEX IF NOT EXISTS idx_work_items_component ON work_items(component_id);
    CREATE INDEX IF NOT EXISTS idx_work_items_severity ON work_items(severity);
    CREATE INDEX IF NOT EXISTS idx_rca_work_item ON rca_records(work_item_id);
  `);
}

async function connectMongo() {
  const uri = process.env.MONGO_URI || 'mongodb://localhost:27017/ims_signals';
  mongoClient = new MongoClient(uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
  });
  await mongoClient.connect();
  mongoDb = mongoClient.db();

  // Create TTL index on raw signals (keep for 30 days)
  const signalsCol = mongoDb.collection('raw_signals');
  await signalsCol.createIndex({ received_at: 1 }, { expireAfterSeconds: 2592000 });
  await signalsCol.createIndex({ component_id: 1, received_at: -1 });
  await signalsCol.createIndex({ work_item_id: 1 });
  logger.info('✅ MongoDB connected');
}

async function connectRedis() {
  redisClient = createClient({
    socket: {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT) || 6379,
      reconnectStrategy: (retries) => Math.min(retries * 100, 3000),
    },
  });
  redisClient.on('error', (err) => logger.warn('Redis error:', err.message));
  await redisClient.connect();
  logger.info('✅ Redis connected');
}

async function closeConnections() {
  if (pgPool) await pgPool.end();
  if (mongoClient) await mongoClient.close();
  if (redisClient) await redisClient.quit();
}

function getPgPool() { return pgPool; }
function getMongoDb() { return mongoDb; }
function getRedisClient() { return redisClient; }

module.exports = {
  connectDatabases,
  closeConnections,
  getPgPool,
  getMongoDb,
  getRedisClient,
};
