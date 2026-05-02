const { Pool } = require('pg');
const config = require('../config');
const logger = require('../logger');

let pool;

async function getPool() {
  if (!pool) {
    pool = new Pool(config.postgres);
    pool.on('error', (err) => logger.error('Postgres pool error', { err: err.message }));
  }
  return pool;
}

async function query(text, params, retries = 3) {
  const db = await getPool();
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const result = await db.query(text, params);
      return result;
    } catch (err) {
      if (attempt === retries) throw err;
      logger.warn(`Postgres query retry ${attempt}/${retries}`, { err: err.message });
      await new Promise((r) => setTimeout(r, 100 * attempt));
    }
  }
}

async function transaction(fn) {
  const db = await getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function initialize() {
  logger.info('Initializing PostgreSQL schema...');
  await query(`
    CREATE TABLE IF NOT EXISTS work_items (
      id UUID PRIMARY KEY,
      component_id VARCHAR(255) NOT NULL,
      severity VARCHAR(10) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      title TEXT NOT NULL,
      description TEXT,
      signal_count INTEGER DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ,
      closed_at TIMESTAMPTZ
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS rca_records (
      id UUID PRIMARY KEY,
      work_item_id UUID NOT NULL REFERENCES work_items(id),
      incident_start TIMESTAMPTZ NOT NULL,
      incident_end TIMESTAMPTZ NOT NULL,
      root_cause_category VARCHAR(100) NOT NULL,
      fix_applied TEXT NOT NULL,
      prevention_steps TEXT NOT NULL,
      mttr_seconds INTEGER NOT NULL,
      submitted_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await query(`CREATE INDEX IF NOT EXISTS idx_work_items_status ON work_items(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_work_items_component ON work_items(component_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_work_items_severity ON work_items(severity);`);
  logger.info('PostgreSQL schema ready');
}

async function healthCheck() {
  try {
    await query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

module.exports = { query, transaction, initialize, healthCheck };
