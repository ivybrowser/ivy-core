// SPDX-License-Identifier: Apache-2.0
// Site permissions: the kinds a site has to ask for.
export type PermKind = 'camera' | 'microphone' | 'location' | 'notifications' | 'midi' | 'clipboard' | 'screen' | 'windows' | 'idle' | 'network' | 'loopback' | 'fonts';
export type PermValue = 'allow' | 'block';

/** label: for a settings page. verb: as in = "<site> wants to ...". */
export const PERM_KINDS: { id: PermKind; label: string; verb: string }[] = [
  { id: 'camera', label: 'Camera', verb: 'use your camera' },
  { id: 'microphone', label: 'Microphone', verb: 'use your microphone' },
  { id: 'location', label: 'Location', verb: 'know your location' },
  { id: 'notifications', label: 'Notifications', verb: 'show notifications' },
  { id: 'midi', label: 'MIDI devices', verb: 'use your MIDI devices' },
  { id: 'clipboard', label: 'Clipboard', verb: 'see what you copied' },
  { id: 'screen', label: 'Screen sharing', verb: 'share your screen' },
  { id: 'windows', label: 'Window management', verb: 'see and place windows on your screens' },
  { id: 'network', label: 'Local network', verb: 'connect to devices on your local network' },
  { id: 'loopback', label: 'Local apps', verb: 'connect to apps running on this computer' },
  { id: 'fonts', label: 'Local fonts', verb: 'see which fonts are installed on this computer' },
  { id: 'idle', label: 'Idle detection', verb: 'know when you are idle' },
];
export const isPermKind = (k: unknown): k is PermKind => PERM_KINDS.some(x => x.id === k);

/** "wants to ..." text for one request (camera + microphone read as one thing). */
export function permPhrase(kinds: PermKind[]): string {
  const k = [...new Set(kinds)];
  const both = k.includes('camera') && k.includes('microphone');
  const parts: string[] = [];
  if (both) parts.push('use your camera and microphone');
  for (const x of k) { if (both && (x === 'camera' || x === 'microphone')) continue; parts.push(PERM_KINDS.find(p => p.id === x)!.verb); }
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0] ?? '';
}
