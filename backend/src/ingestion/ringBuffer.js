/**
 * Lock-free circular ring buffer for burst absorption.
 * Absorbs up to `capacity` signals in memory when persistence is slow.
 * Provides backpressure by returning false when full.
 */
class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.buffer = new Array(capacity);
    this.head = 0; // next write position
    this.tail = 0; // next read position
    this.size = 0;
  }

  push(item) {
    if (this.size === this.capacity) return false; // buffer full - backpressure signal
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    this.size++;
    return true;
  }

  pop() {
    if (this.size === 0) return null;
    const item = this.buffer[this.tail];
    this.buffer[this.tail] = undefined; // GC-friendly
    this.tail = (this.tail + 1) % this.capacity;
    this.size--;
    return item;
  }

  popBatch(maxItems) {
    const batch = [];
    while (batch.length < maxItems && this.size > 0) {
      batch.push(this.pop());
    }
    return batch;
  }

  get length() { return this.size; }
  get isFull() { return this.size === this.capacity; }
  get isEmpty() { return this.size === 0; }
  get fillRatio() { return this.size / this.capacity; }
}

module.exports = RingBuffer;
