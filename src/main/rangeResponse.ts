// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.png': 'image/png' };
/** Plain file response that answers byte ranges (206 + Accept-Ranges). A media player only lets the user seek when the server answers ranges. */
export function rangeResponse(file: string, range: string | null): Response {
  const size = fs.statSync(file).size, type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const base = { 'content-type': type, 'accept-ranges': 'bytes' };
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (range && !m) return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } });
  let start = 0, end = size - 1;
  if (m) {
    if (m[1] === '') { start = Math.max(0, size - Number(m[2])); } else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
    if (!(start <= end) || start >= size) return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } });
  }
  if (!size) return new Response(null, { status: 200, headers: { ...base, 'content-length': '0' } });
  const body = Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream;
  return new Response(body, { status: m ? 206 : 200, headers: { ...base, 'content-length': String(end - start + 1), ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
}
