// SPDX-License-Identifier: Apache-2.0
// The demo page's only door to the main process: a few named actions.
import { contextBridge, ipcRenderer } from 'electron';
import type { DemoApi, DemoState } from './types';

const api: DemoApi = {
  navigate: t => ipcRenderer.send('demo:navigate', String(t)),
  back: () => ipcRenderer.send('demo:back'),
  forward: () => ipcRenderer.send('demo:forward'),
  reload: () => ipcRenderer.send('demo:reload'),
  newTab: () => ipcRenderer.send('demo:new-tab'),
  closeTab: id => ipcRenderer.send('demo:close-tab', Number(id)),
  selectTab: id => ipcRenderer.send('demo:select-tab', Number(id)),
  onState: cb => { ipcRenderer.on('demo:state', (_e, s: DemoState) => cb(s)); ipcRenderer.send('demo:ready'); },
};
contextBridge.exposeInMainWorld('demo', api);
