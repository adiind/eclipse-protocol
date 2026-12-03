// Static file handler shared by the real server (server/index.js) and the screenshot tool.
// URL map:
//   /                      -> client/index.html
//   /src/... /dev/... /assets/...   -> client/...
//   /shared/...            -> shared/...            (same ES modules the server uses)
//   /vendor/three/...      -> node_modules/three/... (build/ and examples/jsm/)
//   /vendor/fonts/<pkg>/... -> node_modules/@fontsource/<pkg>/...
//   /shots/...             -> shots/...
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};

const MOUNTS = [
  ['/shared/', path.join(ROOT, 'shared')],
  ['/vendor/three/', path.join(ROOT, 'node_modules', 'three')],
  ['/vendor/fonts/', path.join(ROOT, 'node_modules', '@fontsource')],
  ['/shots/', path.join(ROOT, 'shots')],
  ['/', path.join(ROOT, 'client')],
];

/** Returns true if it handled the request. */
export function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return false; }
  if (pathname === '/') pathname = '/index.html';
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    const file = path.resolve(dir, pathname.slice(prefix.length));
    if (file !== dir && !file.startsWith(dir + path.sep)) break;          // no escaping the mount
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (!stat.isFile()) continue;
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
    return true;
  }
  return false;
}
