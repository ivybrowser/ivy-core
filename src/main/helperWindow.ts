// SPDX-License-Identifier: Apache-2.0
// Helper windows (a drag preview, a mini player) are no windows of their own to the user: screen recorders, meeting apps and window pickers
// leave them out of their lists. This is no content protection: a full-screen recording still shows them.
// Windows: a tool window is what those lists leave out; skipTaskbar alone only removes the taskbar button.
// macOS: an empty window name, and left out of the Window menu.
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';

export const helperWindowOptions = (platform: NodeJS.Platform = process.platform): BrowserWindowConstructorOptions =>
  ({ skipTaskbar: true, ...(platform === 'win32' ? { type: 'toolbar' } : platform === 'darwin' ? { title: '' } : {}) });

const helpers = new Set<BrowserWindow>();

/** Call right after making a helper window. */
export function markHelperWindow(win: BrowserWindow, platform: NodeJS.Platform = process.platform) {
  helpers.add(win);
  win.once('closed', () => helpers.delete(win));
  if (platform !== 'darwin') return;
  win.excludedFromShownWindowsMenu = true;
  win.on('page-title-updated', e => e.preventDefault()); // (the page would name the window again)
  win.setTitle('');
}

/** The capture source ids of the helper windows alive now ("window:<handle>:<n>"): the second part names the window. */
export function isHelperSource(sourceId: string): boolean {
  const handle = sourceId.split(':')[1];
  return [...helpers].some(w => !w.isDestroyed() && w.getMediaSourceId().split(':')[1] === handle);
}
