/**
 * Loopback static server used by the `serve_node` tool.
 *
 * It deliberately lives in the existing Host Node process: there is no
 * executable `node` to spawn on this device, and the app sandbox denies
 * execve for external binaries. The server is therefore an in-process HTTP
 * task, not a separate Node instance.
 */
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function allowedRoots() {
  return [process.env.DSHM_PUBLIC_DOWNLOAD, process.env.DSHM_HOME, process.env.DSHM_SANDBOX_HOME]
    .filter((v) => typeof v === 'string' && v.length > 0)
    .map((v) => resolve(v));
}

function underRoot(path, root) {
  return path === root || path.startsWith(root + sep);
}

export function resolveServeRoot(raw) {
  const roots = allowedRoots();
  const candidate = resolve(String(raw || roots[0] || ''));
  if (roots.length === 0) {
    throw new Error('serve_node: no workspace root is available');
  }
  if (!roots.some((root) => underRoot(candidate, root))) {
    throw new Error('serve_node: root must be inside the workspace or DSHM_HOME');
  }
  if (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    throw new Error('serve_node: root is not a directory');
  }
  const real = realpathSync(candidate);
  if (!roots.some((root) => underRoot(real, root))) {
    throw new Error('serve_node: root resolves outside the allowed roots');
  }
  return real;
}

function safeFile(root, requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const candidate = resolve(root, '.' + decoded);
  if (!underRoot(candidate, root)) return null;
  let real;
  try {
    real = realpathSync(candidate);
  } catch {
    return null;
  }
  if (!underRoot(real, root)) return null;
  const stat = statSync(real);
  if (stat.isDirectory()) {
    const index = resolve(real, 'index.html');
    if (!existsSync(index)) return null;
    real = realpathSync(index);
    if (!underRoot(real, root)) return null;
  }
  if (!statSync(real).isFile()) return null;
  return real;
}

export async function startStaticServer({ root: rawRoot, port = 0, entry = '' }) {
  const root = resolveServeRoot(rawRoot);
  const requested = Number(port);
  if (!Number.isInteger(requested) || requested < 0 || requested > 65535) {
    throw new Error('serve_node: port must be 0-65535');
  }
  const prefix = String(entry || '').replace(/^\/+/, '');
  if (prefix.includes('..')) {
    throw new Error('serve_node: entry must stay inside the root');
  }
  const server = createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' });
      response.end('method not allowed');
      return;
    }
    let pathname = '/';
    try {
      pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      response.writeHead(400); response.end('bad request'); return;
    }
    const file = safeFile(root, pathname);
    if (file === null) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    const stat = statSync(file);
    response.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': 'no-store',
      /* No X-Frame-Options / CSP: the right-sidebar browser is an iframe. */
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(requested, '127.0.0.1', () => {
      server.off('error', rejectPromise);
      resolvePromise();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : requested;
  const url = `http://127.0.0.1:${actualPort}/${prefix}`;
  return {
    root,
    port: actualPort,
    url,
    close: () => new Promise((resolvePromise) => server.close(() => resolvePromise())),
  };
}
