import { Signal } from '../types';
import { logger } from '../observability/logger';
import { incrSignalCounter } from '../storage/redis';

type FlushCallback = (signals: Signal[]) => Promise<void>;

/**
 * In-memory ring-buffer that absorbs bursts up to MAX_SIZE signals.
 * Flushes every FLUSH_INTERVAL_MS or when the buffer reaches FLUSH_BATCH_SIZE.
 * If the persistence layer is slow, signals accumulate here rather than crashing.
 */
export class SignalBuffer {
  private buffer: Signal[] = [];
  private flushTimer: NodeJS.Timer | null = null;
  private flushing = false;

  private readonly MAX_SIZE = 100_000;
  private readonly FLUSH_INTERVAL_MS = 500;
  private readonly FLUSH_BATCH_SIZE = 1_000;

  constructor(private readonly onFlush: FlushCallback) {
    this.startTimer();
  }

  push(signal: Signal): boolean {
    if (this.buffer.length >= this.MAX_SIZE) {
      logger.warn('Signal buffer full — dropping signal', { componentId: signal.componentId });
      return false;
    }
    this.buffer.push(signal);
    // Track for throughput metrics (fire-and-forget)
    incrSignalCounter().catch(() => {});

    if (this.buffer.length >= this.FLUSH_BATCH_SIZE) {
      this.flush();
    }
    return true;
  }

  private startTimer(): void {
    this.flushTimer = setInterval(() => this.flush(), this.FLUSH_INTERVAL_MS);
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.buffer.length === 0) return;
    this.flushing = true;
    const batch = this.buffer.splice(0, this.FLUSH_BATCH_SIZE);
    try {
      await this.onFlush(batch);
    } catch (err) {
      logger.error('Flush failed — signals re-queued', { count: batch.length });
      // Re-queue at front (backpressure: don't lose data)
      this.buffer.unshift(...batch);
    } finally {
      this.flushing = false;
    }
  }

  size(): number { return this.buffer.length; }

  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer as NodeJS.Timeout);
  }
}
