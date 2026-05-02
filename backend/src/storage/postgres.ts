import { Pool, PoolClient } from 'pg';
import { WorkItem, RCA } from '../types';
import { logger } from '../observability/logger';

let pool: Pool;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'ims',
      user: process.env.POSTGRES_USER || 'ims',
      password: process.env.POSTGRES_PASSWORD || 'ims_password',
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    pool.on('error', (err) => logger.error('PG pool error', { err: err.message }));
  }
  return pool;
}

export async function initPostgres(): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS work_items (
        id UUID PRIMARY KEY,
        component_id VARCHAR(255) NOT NULL,
        component_type VARCHAR(50) NOT NULL,
        severity VARCHAR(5) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
        signal_count INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        assignee VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS rca_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        work_item_id UUID NOT NULL REFERENCES work_items(id),
        incident_start TIMESTAMPTZ NOT NULL,
        incident_end TIMESTAMPTZ NOT NULL,
        root_cause_category VARCHAR(100) NOT NULL,
        fix_applied TEXT NOT NULL,
        prevention_steps TEXT NOT NULL,
        mttr_minutes NUMERIC,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_work_items_status ON work_items(status);
      CREATE INDEX IF NOT EXISTS idx_work_items_component ON work_items(component_id);
      CREATE INDEX IF NOT EXISTS idx_work_items_severity ON work_items(severity);
      CREATE INDEX IF NOT EXISTS idx_rca_work_item ON rca_records(work_item_id);
    `);
    logger.info('PostgreSQL schema initialized');
  } finally {
    client.release();
  }
}

export async function upsertWorkItem(item: WorkItem): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO work_items
        (id, component_id, component_type, severity, status, signal_count, title, assignee, created_at, updated_at, resolved_at, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         signal_count = EXCLUDED.signal_count,
         updated_at = EXCLUDED.updated_at,
         resolved_at = EXCLUDED.resolved_at,
         closed_at = EXCLUDED.closed_at,
         assignee = EXCLUDED.assignee`,
      [
        item.id, item.componentId, item.componentType, item.severity,
        item.status, item.signalCount, item.title, item.assignee || null,
        item.createdAt, item.updatedAt, item.resolvedAt || null, item.closedAt || null,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function saveRCA(workItemId: string, rca: RCA): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Delete existing RCA for idempotency
    await client.query('DELETE FROM rca_records WHERE work_item_id = $1', [workItemId]);
    await client.query(
      `INSERT INTO rca_records (work_item_id, incident_start, incident_end, root_cause_category, fix_applied, prevention_steps, mttr_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [workItemId, rca.incidentStart, rca.incidentEnd, rca.rootCauseCategory, rca.fixApplied, rca.preventionSteps, rca.mttrMinutes || null]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getWorkItemById(id: string): Promise<WorkItem | null> {
  const result = await getPool().query(
    `SELECT wi.*, r.incident_start, r.incident_end, r.root_cause_category,
            r.fix_applied, r.prevention_steps, r.mttr_minutes
     FROM work_items wi
     LEFT JOIN rca_records r ON r.work_item_id = wi.id
     WHERE wi.id = $1`,
    [id]
  );
  if (result.rows.length === 0) return null;
  return rowToWorkItem(result.rows[0]);
}

export async function getAllWorkItems(status?: string): Promise<WorkItem[]> {
  const query = status
    ? `SELECT wi.*, r.incident_start, r.incident_end, r.root_cause_category, r.fix_applied, r.prevention_steps, r.mttr_minutes
       FROM work_items wi LEFT JOIN rca_records r ON r.work_item_id = wi.id
       WHERE wi.status = $1 ORDER BY wi.created_at DESC LIMIT 100`
    : `SELECT wi.*, r.incident_start, r.incident_end, r.root_cause_category, r.fix_applied, r.prevention_steps, r.mttr_minutes
       FROM work_items wi LEFT JOIN rca_records r ON r.work_item_id = wi.id
       ORDER BY wi.created_at DESC LIMIT 100`;
  const result = await getPool().query(query, status ? [status] : []);
  return result.rows.map(rowToWorkItem);
}

function rowToWorkItem(row: Record<string, unknown>): WorkItem {
  const item: WorkItem = {
    id: row.id as string,
    componentId: row.component_id as string,
    componentType: row.component_type as WorkItem['componentType'],
    severity: row.severity as WorkItem['severity'],
    status: row.status as WorkItem['status'],
    signalCount: row.signal_count as number,
    title: row.title as string,
    assignee: row.assignee as string | undefined,
    createdAt: new Date(row.created_at as string),
    updatedAt: new Date(row.updated_at as string),
    resolvedAt: row.resolved_at ? new Date(row.resolved_at as string) : undefined,
    closedAt: row.closed_at ? new Date(row.closed_at as string) : undefined,
  };
  if (row.root_cause_category) {
    item.rca = {
      incidentStart: new Date(row.incident_start as string),
      incidentEnd: new Date(row.incident_end as string),
      rootCauseCategory: row.root_cause_category as RCA['rootCauseCategory'],
      fixApplied: row.fix_applied as string,
      preventionSteps: row.prevention_steps as string,
      mttrMinutes: row.mttr_minutes as number | undefined,
    };
  }
  return item;
}
