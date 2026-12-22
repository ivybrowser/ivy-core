// SPDX-License-Identifier: Apache-2.0
// One window's repeating jobs: all of them end when the window is gone.
export class WindowTimers {
  private ids = new Set<ReturnType<typeof setTimeout>>();
  private done = false;
  every(ms: number, fn: () => void) { if (!this.done) this.keep(setInterval(fn, ms)); }
  after(ms: number, fn: () => void) {
    if (this.done) return;
    const t = setTimeout(() => { this.ids.delete(t); fn(); }, ms);
    this.keep(t);
  }
  private keep(t: ReturnType<typeof setTimeout>) { t.unref?.(); this.ids.add(t); }
  /** the window closed: nothing runs any more, and nothing new starts */
  stop() {
    this.done = true;
    for (const t of this.ids) clearTimeout(t); // (clears intervals too)
    this.ids.clear();
  }
}
