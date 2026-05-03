const { SignalBuffer } = require('../src/ingestion/ringBuffer');

describe('SignalBuffer', () => {
  test('accepts signals up to capacity', () => {
    const buf = new SignalBuffer(10);
    for (let i = 0; i < 10; i++) {
      expect(buf.push({ id: i })).toBe(true);
    }
    expect(buf.size).toBe(10);
  });

  test('rejects signals when at capacity (backpressure)', () => {
    const buf = new SignalBuffer(5);
    for (let i = 0; i < 5; i++) buf.push({ id: i });
    expect(buf.push({ id: 'overflow' })).toBe(false);
    expect(buf.droppedCount).toBe(1);
  });

  test('drains correct number of signals', () => {
    const buf = new SignalBuffer(100);
    for (let i = 0; i < 50; i++) buf.push({ id: i });
    const drained = buf.drain(20);
    expect(drained.length).toBe(20);
    expect(buf.size).toBe(30);
  });

  test('drain respects FIFO order', () => {
    const buf = new SignalBuffer(10);
    buf.push({ id: 1 });
    buf.push({ id: 2 });
    buf.push({ id: 3 });
    const drained = buf.drain(3);
    expect(drained[0].id).toBe(1);
    expect(drained[1].id).toBe(2);
    expect(drained[2].id).toBe(3);
  });

  test('wraps around correctly (ring buffer)', () => {
    const buf = new SignalBuffer(4);
    for (let i = 0; i < 4; i++) buf.push({ id: i });
    buf.drain(2); // remove 0, 1
    buf.push({ id: 4 });
    buf.push({ id: 5 });
    const all = buf.drain(4);
    expect(all.map(s => s.id)).toEqual([2, 3, 4, 5]);
  });

  test('getStats returns accurate info', () => {
    const buf = new SignalBuffer(100);
    for (let i = 0; i < 30; i++) buf.push({ id: i });
    const stats = buf.getStats();
    expect(stats.buffered).toBe(30);
    expect(stats.capacity).toBe(100);
    expect(stats.totalIngested).toBe(30);
  });
});
