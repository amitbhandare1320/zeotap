/**
 * Debouncer: Groups signals by component_id within a time window.
 * If 100+ signals arrive for the same component within DEBOUNCE_WINDOW_MS,
 * only one Work Item is created, and all signals are linked to it.
 */
class Debouncer {
  constructor(windowMs = 10000, threshold = 100) {
    this.windowMs = windowMs;
    this.threshold = threshold;
    // Map<componentId, { signals: [], workItemId: string|null, timer: NodeJS.Timeout }>
    this.windows = new Map();
    this.onFlush = null; // callback: (componentId, signals, shouldCreateWorkItem) => void
  }

  /**
   * Add a signal. Returns whether a new work item should be created.
   */
  add(signal) {
    const { component_id } = signal;

    if (!this.windows.has(component_id)) {
      this.windows.set(component_id, {
        signals: [],
        workItemId: null,
        firstSignalAt: Date.now(),
        timer: setTimeout(() => this._flush(component_id), this.windowMs),
        thresholdReached: false,
      });
    }

    const win = this.windows.get(component_id);
    win.signals.push(signal);

    // Threshold reached for first time → trigger immediate work item creation
    if (!win.thresholdReached && win.signals.length >= this.threshold) {
      win.thresholdReached = true;
      return { createWorkItem: true, signals: win.signals };
    }

    // Already have a work item → just link signals
    if (win.workItemId) {
      return { createWorkItem: false, workItemId: win.workItemId, signals: [signal] };
    }

    // Below threshold, first signal → create work item immediately
    if (win.signals.length === 1) {
      return { createWorkItem: true, signals: win.signals };
    }

    // Within window, below threshold, work item not yet assigned → queue
    return { createWorkItem: false, workItemId: null, signals: [signal] };
  }

  setWorkItemId(component_id, workItemId) {
    const win = this.windows.get(component_id);
    if (win) win.workItemId = workItemId;
  }

  getPendingSignals(component_id) {
    const win = this.windows.get(component_id);
    return win ? win.signals : [];
  }

  _flush(component_id) {
    const win = this.windows.get(component_id);
    if (!win) return;
    if (this.onFlush) this.onFlush(component_id, win.signals, win.workItemId);
    this.windows.delete(component_id);
  }

  getStats() {
    return {
      activeWindows: this.windows.size,
      pendingSignals: Array.from(this.windows.values()).reduce((s, w) => s + w.signals.length, 0),
    };
  }
}

module.exports = { Debouncer };
