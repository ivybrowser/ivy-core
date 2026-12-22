// SPDX-License-Identifier: Apache-2.0
// Stands in for Electron in the unit tests. Only what the tested modules touch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ivy-core-profile-'));
process.on('exit', () => fs.rmSync(profile, { recursive: true, force: true }));

export const app = {
  getPath: () => profile,
  getVersion: () => '0.0.0',
  getApplicationNameForProtocol: (url: string) => (url.startsWith('mailto:') ? 'Mail' : ''),
  on() { /* no events */ },
};
export const opened: string[] = [];
export const shell = { openExternal: async (url: string) => { opened.push(url); } };
export const webContents = { fromFrame: () => null };
