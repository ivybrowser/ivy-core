// SPDX-License-Identifier: Apache-2.0
// Is this a quiet moment for a background download? The rules are in updateQuietCore.ts.
import { app, powerMonitor, webContents } from 'electron';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { windowsTool } from './windowsTool';
import { cpuLoad, isQuiet, type CpuTimes } from './updateQuietCore';

/** The app sets this: is a download of the user's own running? */
let ownDownloads: () => boolean = () => false;
export function setOwnDownloads(f: () => boolean) { ownDownloads = f; }

let last: { at: number; t: CpuTimes } | null = null;
/** The whole computer's processor use since the previous look; 1 (busy) when there is no recent look to compare with. */
function cpu(): number {
  const t = os.cpus().reduce<CpuTimes>((s, c) => ({ idle: s.idle + c.times.idle, all: s.all + c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle }), { idle: 0, all: 0 });
  const before = last, at = Date.now();
  if (before && at - before.at < 500) return cpuLoad(before.t, t); // (too short to judge alone: the older look stays the one to compare with)
  last = { at, t };
  return before && at - before.at < 120_000 ? cpuLoad(before.t, t) : 1;
}

const METERED_REST_MS = 30 * 60_000;
let metered: { yes: boolean; until: number } | null = null;

/** Is this a quiet moment? `running`: a download is going on already (its own work may use some processor time). Any doubt counts as no. */
export function quietNow(running: boolean): boolean {
  try {
    const all = webContents.getAllWebContents().filter(w => !w.isDestroyed());
    return isQuiet({
      idleSec: powerMonitor.getSystemIdleTime(), battery: powerMonitor.isOnBatteryPower(), loading: all.some(w => w.isLoadingMainFrame()),
      sound: all.some(w => w.isCurrentlyAudible()), downloads: ownDownloads(), cpu: cpu(), metered: !!metered?.yes && Date.now() < metered.until,
    }, running);
  } catch { return false; }
}

/** Is this connection metered, roaming or over its data limit? Windows' own answer, kept for half an
 *  hour. Elsewhere, or when Windows doesn't say, it counts as not metered. */
export function meteredNow(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (metered && Date.now() < metered.until) return Promise.resolve(metered.yes);
  const ask = `$p = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]::GetInternetConnectionProfile(); if ($p) { $c = $p.GetConnectionCost(); if ($c.Roaming -or $c.OverDataLimit -or ('Fixed', 'Variable' -contains [string]$c.NetworkCostType)) { 'metered' } }`;
  return new Promise(resolve => {
    execFile(windowsTool('powershell'), ['-NoProfile', '-NonInteractive', '-Command', ask], { windowsHide: true, timeout: 20_000, cwd: app.getPath('temp') }, (_e, stdout) => {
      metered = { yes: String(stdout).trim() === 'metered', until: Date.now() + METERED_REST_MS };
      resolve(metered.yes);
    });
  });
}
