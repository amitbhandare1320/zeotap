/**
 * SignalBuffer — Lock-free circular ring buffer for burst absorption.
 * Absorbs up to `capacity` signals when persistence layer is slow.
 * Provides explicit backpressure by returning false when full.
 */
class SignalBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this._buf = new Array(capacity);
    this._head = 0;
    this._tail = 0;
    this.size = 0;
    this.droppedCount = 0;
    this.totalIngested = 0;
  }

  push(item) {
    if (this.size === this.capacity) {
      this.droppedCount++;
      return false; // backpressure
    }
    this._buf[this._head] = item;
    this._head = (this._head + 1) % this.capacity;
    this.size++;
    this.totalIngested++;
    return true;
  }

  drain(maxItems) {
    const batch = [];
    while (batch.length < maxItems && this.size > 0) {
      batch.push(this._buf[this._tail]);
      this._buf[this._tail] = undefined;
      this._tail = (this._tail + 1) % this.capacity;
      this.size--;
    }
    return batch;
  }

  getStats() {
    return {
      buffered: this.size,
      capacity: this.capacity,
      totalIngested: this.totalIngested,
      dropped: this.droppedCount,
      fillRatio: this.size / this.capacity,
    };
  }

  get isFull() { return this.size === this.capacity; }
  get isEmpty() { return this.size === 0; }
}

// Legacy alias used by signalProcessor
class RingBuffer extends SignalBuffer {
  constructor(capacity) { super(capacity); }
  pop() { const r = this.drain(1); return r.length ? r[0] : null; }
  popBatch(n) { return this.drain(n); }
  get length() { return this.size; }
  get fillRatio() { return this.size / this.capacity; }
}

module.exports = { SignalBuffer, RingBuffer };
