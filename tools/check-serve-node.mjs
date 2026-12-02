#!/usr/bin/env node
/**
 * 无设备测试：serve_node 的静态 loopback 服务。
 * 只测试 server.mjs 的 HTTP 行为；工具注册层由 DSH 的 defineTool 负责。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStaticServer } from '../hostcore/plugins/dshm-serve-node/lib/server.mjs';

const root = mkdtempSync(join(tmpdir(), 'serve-node-'));
process.env.DSHM_HOME = root;
writeFileSync(join(root, 'index.html'), '<h1>ok</h1>');
writeFileSync(join(root, 'app.js'), 'console.log("ok")');

const server = await startStaticServer({ root });
const base = server.url.replace(/\/$/, '');
try {
  const index = await fetch(base + '/');
  assert.equal(index.status, 200);
  assert.match(await index.text(), /ok/);

  const js = await fetch(base + '/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') || '', /javascript/);

  const missing = await fetch(base + '/missing.txt');
  assert.equal(missing.status, 404);

  const traversal = await fetch(base + '/../etc/passwd');
  assert.equal(traversal.status, 404);

  const method = await fetch(base + '/index.html', { method: 'POST' });
  assert.equal(method.status, 405);
} finally {
  await server.close();
  rmSync(root, { recursive: true, force: true });
}
console.log('serve_node static server: ok');
