// SPDX-License-Identifier: Apache-2.0
// When an update may download by itself: only while nobody uses the computer and nothing would notice it. Pure code, without Electron.
export interface QuietState { /** seconds since the last key, mouse or touch */ idleSec: number; battery: boolean; loading: boolean; sound: boolean; downloads: boolean; /** 0 to 1, the whole computer */ cpu: number; metered: boolean }
export interface CpuTimes { idle: number; all: number }
/** Nobody has touched the computer for this long. */
export const IDLE_S = 60;
/** How fast a quiet download goes, in bytes per second. */
export const QUIET_RATE = 2 * 1024 * 1024;

/** Is this a quiet moment? `running`: a download is going on already (its own work may use some processor time). */
export function isQuiet(s: QuietState, running: boolean): boolean {
  return s.idleSec >= IDLE_S && !s.battery && !s.loading && !s.sound && !s.downloads && !s.metered && s.cpu < (running ? 0.5 : 0.25);
}
export function cpuLoad(a: CpuTimes, b: CpuTimes): number {
  const all = b.all - a.all;
  return all > 0 ? Math.min(1, Math.max(0, 1 - (b.idle - a.idle) / all)) : 1;
}
