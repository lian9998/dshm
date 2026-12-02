/**
 * dshm-serve-node — the `serve_node` tool.
 *
 * There is no separate Node executable on this device. This tool starts a
 * static HTTP server in the **existing** Host Node process, rooted in the
 * app-owned workspace. The right-sidebar browser (an ArkWeb iframe) can open
 * the returned loopback URL.
 *
 * It is not a general Node application server: the agent-generated server-side
 * code cannot be executed here (standard mode has no run_code, and child
 * processes are denied). Serve static HTML/JS/CSS/assets; do computation in
 * the page (ArkWeb JIT) or in Host tools.
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { startStaticServer } from './server.mjs';

export const name = 'dshm-serve-node';
export const inject = ['tools'];

const DESCRIPTION = [
  'Start or stop a static HTTP server in the existing DSH host Node process. This does NOT spawn a separate Node process; the app sandbox has no executable node.',
  'It binds to 127.0.0.1 on an ephemeral port (or a requested port) and serves files under the workspace/DSHM_HOME only. The app right-sidebar browser can open the returned URL directly.',
  'Use it to preview agent-generated HTML/JS/CSS or bundled static apps. Server-side JS execution is not available; page code runs in the ArkWeb JIT if the browser opens it.',
  'The server stays alive while the host process is alive. Backgrounding the app may suspend it because DSHM does not request background-running permissions. Use action "stop" to close it.',
].join(' ');

const servers = new Map();

function idOf(value) {
  const id = String(value || 'main').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) {
    throw new Error('serve_node: id must be 1-64 letters, digits, dot, underscore or dash');
  }
  return id;
}

async function handle(args) {
  const action = String(args.action || 'start');
  if (action === 'start') {
    const id = idOf(args.id);
    if (servers.has(id)) {
      throw new Error(`serve_node: "${id}" is already running; stop it first`);
    }
    const started = await startStaticServer({
      root: args.root,
      port: args.port ?? 0,
      entry: args.entry ?? '',
    });
    servers.set(id, started);
    return {
      ok: true,
      action,
      id,
      url: started.url,
      root: started.root,
      port: started.port,
      running: [...servers.keys()],
    };
  }
  if (action === 'stop') {
    const id = idOf(args.id);
    const started = servers.get(id);
    if (started === undefined) {
      return { ok: true, action, id, url: '', root: '', port: 0, running: [...servers.keys()] };
    }
    servers.delete(id);
    await started.close();
    return { ok: true, action, id, url: started.url, root: started.root, port: started.port, running: [...servers.keys()] };
  }
  if (action === 'status') {
    return {
      ok: true,
      action,
      id: '',
      url: '',
      root: '',
      port: 0,
      running: [...servers.keys()],
    };
  }
  throw new Error('serve_node: action must be start, stop or status');
}

function apply(ctx) {
  ctx.effect(() => () => {
    for (const started of servers.values()) {
      started.close().catch(() => {});
    }
    servers.clear();
  });
  ctx.tools.register(defineTool({
    name: 'serve_node',
    description: DESCRIPTION,
    parameters: {
      action: {
        type: 'string',
        enum: ['start', 'stop', 'status'],
        description: 'start a server (default), stop one, or list running servers.',
      },
      root: {
        type: 'string',
        description: 'Directory to serve; must be inside the workspace/DSHM_HOME. Defaults to Download/<bundle> or DSHM_HOME.',
      },
      port: {
        type: 'number',
        description: 'Loopback port; 0 (default) picks an ephemeral port; otherwise 1-65535.',
      },
      entry: {
        type: 'string',
        description: 'Optional relative entry path appended to the returned URL, e.g. "index.html".',
      },
      id: {
        type: 'string',
        description: 'Server id for start/stop; defaults to "main".',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          action: { type: 'string', required: true },
          id: { type: 'string', required: true },
          url: { type: 'string', required: true },
          root: { type: 'string', required: true },
          port: { type: 'number', required: true },
          running: { type: 'array', items: { type: 'string' }, required: true },
        },
      },
      render(_args, value) {
        const lines = [`serve_node: ${value.action}${value.id ? ` (${value.id})` : ''}`];
        if (value.url) lines.push(`URL: ${value.url}`);
        if (value.root) lines.push(`Root: ${value.root}`);
        if (value.running.length > 0) lines.push(`Running: ${value.running.join(', ')}`);
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    async execute(args) {
      return handle(args);
    },
  }));
}

export { apply };
