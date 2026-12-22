// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';

/** The full path of a tool that comes with Windows. By its bare name, a program with that name in the current folder could run instead. */
export function windowsTool(name: 'reg' | 'powershell', root = process.env.SystemRoot ?? ''): string {
  const system = path.win32.join(/^[a-z]:\\[^:*?"<>|]+$/i.test(root) ? root : 'C:\\Windows', 'System32');
  return name === 'reg' ? path.win32.join(system, 'reg.exe') : path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
