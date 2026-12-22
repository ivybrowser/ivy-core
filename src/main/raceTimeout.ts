// SPDX-License-Identifier: Apache-2.0
/** Resolves with the promise's value, or with `TIMED_OUT` when it takes longer than `ms` (the promise itself keeps running; its result is ignored). */
export const TIMED_OUT = Symbol('timed-out');
export function raceTimeout<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise(res => {
    const t = setTimeout(() => res(TIMED_OUT), ms); t.unref?.();
    p.then(v => { clearTimeout(t); res(v); }, () => { clearTimeout(t); res(TIMED_OUT); });
  });
}
export const READ_TIMEOUT_MS = 1500;
