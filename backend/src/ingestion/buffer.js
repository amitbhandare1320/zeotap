/**
 * SignalBuffer: Lock-free ring buffer for high-throughput ingestion.
 * Handles bursts up to 10,000 signals/sec without blocking the HTTP layer.
 * Uses a circular buffer to avoid GC pressure from array shifts.
 */
class SignalBuffer {
  constructor(capacity = 100000) {
    this.capacity = capacity;
    this.buffer = new Array(capacity);
    this.head = 0;   // next write position
    this.tail = 0;   // next read position
    this.size = 0;
    this.droppedCount = 0;
    this.totalIngested = 0;
  }

  /**
   * Non-blocking push. Returns false if buffer is full (backpressure signal).
   */
  push(signal) {
    if (this.size >= this.capacity) {
      this.droppedCount++;
      return false; // Backpressure: drop oldest or reject
    }
    this.buffer[this.head] = signal;
    this.head = (this.head + 1) % this.capacity;
    this.size++;
    this.totalIngested++;
    return true;
  }

  /**
   * Drain up to `maxItems` signals for batch processing.
   */
  drain(maxItems = 500) {
    const items = [];
    const count = Math.min(maxItems, this.size);
    for (let i = 0; i < count; i++) {
      items.push(this.buffer[this.tail]);
      this.buffer[this.tail] = null; // GC friendly
      this.tail = (this.tail + 1) % this.capacity;
      this.size--;
    }
    return items;
  }

  getStats() {
    return {
      buffered: this.size,
      capacity: this.capacity,
      dropped: this.droppedCount,
      totalIngested: this.totalIngested,
      utilizationPct: ((this.size / this.capacity) * 100).toFixed(1),
    };
  }
}

module.exports = { SignalBuffer };
