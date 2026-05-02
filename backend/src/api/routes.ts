import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { v4 as uuidv4 } from 'uuid';
import { Signal, WorkItem, RCA } from '../types';
import { SignalBuffer } from '../ingestion/signalBuffer';
import { getAllWorkItems, getWorkItemById, upsertWorkItem, saveRCA } from '../storage/postgres';
import { getSignalsByWorkItem } from '../storage/mongodb';
import { getDashboardState, getCachedWorkItem, cacheWorkItem, invalidateWorkItemCache, getSignalsPerSec } from '../storage/redis';
import { WorkItemStateContext } from '../workflow/workItemState';
import { broadcastWorkItemUpdate } from './websocket';
import { evictActiveWorkItem } from '../ingestion/processor';
import { logger } from '../observability/logger';

const SignalSchema = z.object({
  componentId: z.string().min(1).max(255),
  componentType: z.enum(['RDBMS', 'NOSQL', 'CACHE', 'API', 'MCP_HOST', 'ASYNC_QUEUE']),
  severity: z.enum(['P0', 'P1', 'P2', 'P3']).optional(),
  message: z.string().min(1).max(2000),
  metadata: z.record(z.unknown()).optional().default({}),
});

const RCASchema = z.object({
  incidentStart: z.string().datetime(),
  incidentEnd: z.string().datetime(),
  rootCauseCategory: z.enum([
    'INFRASTRUCTURE_FAILURE', 'CODE_BUG', 'CONFIGURATION_ERROR',
    'CAPACITY_ISSUE', 'EXTERNAL_DEPENDENCY', 'NETWORK_ISSUE',
    'SECURITY_INCIDENT', 'UNKNOWN',
  ]),
  fixApplied: z.string().min(10),
  preventionSteps: z.string().min(10),
});

const ingestLimiter = rateLimit({
  windowMs: 1000,
  max: 5000,
  message: { error: 'Rate limit exceeded on ingestion endpoint' },
  standardHeaders: true,
  legacyHeaders: false,
});

export function createRouter(signalBuffer: SignalBuffer): Router {
  const router = Router();

  // ── Health ──────────────────────────────────────────────
  router.get('/health', async (_req, res) => {
    const sps = await getSignalsPerSec().catch(() => 0);
    res.json({ status: 'ok', bufferSize: signalBuffer.size(), signalsPerSec: sps, timestamp: new Date() });
  });

  // ── Ingest signals ──────────────────────────────────────
  router.post('/signals', ingestLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const raw = Array.isArray(req.body) ? req.body : [req.body];
      const signals: Signal[] = [];
      for (const item of raw) {
        const parsed = SignalSchema.safeParse(item);
        if (!parsed.success) { res.status(400).json({ error: parsed.error.issues }); return; }
        signals.push({
          id: uuidv4(),
          timestamp: new Date(),
          ...parsed.data,
        } as Signal);
      }
      const accepted = signals.filter((s) => signalBuffer.push(s));
      res.status(202).json({ accepted: accepted.length, dropped: signals.length - accepted.length });
    } catch (err) { next(err); }
  });

  // ── Work Items ───────────────────────────────────────────
  router.get('/work-items', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = req.query.status as string | undefined;
      const items = await getAllWorkItems(status);
      res.json(items);
    } catch (err) { next(err); }
  });

  router.get('/work-items/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cached = await getCachedWorkItem(req.params.id);
      if (cached) { res.json(cached); return; }
      const item = await getWorkItemById(req.params.id);
      if (!item) { res.status(404).json({ error: 'Not found' }); return; }
      await cacheWorkItem(item).catch(() => {});
      res.json(item);
    } catch (err) { next(err); }
  });

  router.get('/work-items/:id/signals', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string || '50'), 200);
      const signals = await getSignalsByWorkItem(req.params.id, limit);
      res.json(signals);
    } catch (err) { next(err); }
  });

  // ── Status transition ────────────────────────────────────
  router.patch('/work-items/:id/status', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await getWorkItemById(req.params.id);
      if (!item) { res.status(404).json({ error: 'Not found' }); return; }

      const { status } = req.body;
      if (!status) { res.status(400).json({ error: 'status required' }); return; }

      const ctx = new WorkItemStateContext(item);
      const updated = ctx.transition(status);

      await upsertWorkItem(updated);
      await invalidateWorkItemCache(updated.id);
      broadcastWorkItemUpdate(updated);

      if (updated.status === 'RESOLVED' || updated.status === 'CLOSED') {
        evictActiveWorkItem(updated.componentId);
      }
      res.json(updated);
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('Invalid transition')) {
        res.status(409).json({ error: err.message }); return;
      }
      next(err);
    }
  });

  // ── RCA ──────────────────────────────────────────────────
  router.post('/work-items/:id/rca', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await getWorkItemById(req.params.id);
      if (!item) { res.status(404).json({ error: 'Not found' }); return; }

      const parsed = RCASchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.issues }); return; }

      const rca: RCA = {
        incidentStart: new Date(parsed.data.incidentStart),
        incidentEnd: new Date(parsed.data.incidentEnd),
        rootCauseCategory: parsed.data.rootCauseCategory,
        fixApplied: parsed.data.fixApplied,
        preventionSteps: parsed.data.preventionSteps,
      };

      // Use state machine to transition to CLOSED with RCA validation
      const ctx = new WorkItemStateContext({ ...item, status: 'RESOLVED' });
      const closed = ctx.transition('CLOSED', rca);

      await saveRCA(closed.id, closed.rca!);
      await upsertWorkItem(closed);
      await invalidateWorkItemCache(closed.id);
      evictActiveWorkItem(closed.componentId);
      broadcastWorkItemUpdate(closed);
      res.json(closed);
    } catch (err: unknown) {
      if (err instanceof Error && (err.message.includes('RCA') || err.message.includes('Invalid transition'))) {
        res.status(422).json({ error: err.message }); return;
      }
      next(err);
    }
  });

  // ── Dashboard ────────────────────────────────────────────
  router.get('/dashboard', async (_req, res: Response, next: NextFunction) => {
    try {
      const cached = await getDashboardState();
      if (cached) { res.json(cached); return; }
      const [all, sps] = await Promise.all([getAllWorkItems(), getSignalsPerSec()]);
      const state = {
        totalOpen: all.filter(w => w.status === 'OPEN').length,
        totalInvestigating: all.filter(w => w.status === 'INVESTIGATING').length,
        totalResolved: all.filter(w => w.status === 'RESOLVED').length,
        totalClosed: all.filter(w => w.status === 'CLOSED').length,
        p0Count: all.filter(w => w.severity === 'P0' && w.status !== 'CLOSED').length,
        p1Count: all.filter(w => w.severity === 'P1' && w.status !== 'CLOSED').length,
        recentWorkItems: all.slice(0, 20),
        signalsPerSec: sps,
        lastUpdated: new Date(),
      };
      res.json(state);
    } catch (err) { next(err); }
  });

  return router;
}
