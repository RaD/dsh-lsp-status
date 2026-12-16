import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';

const LSP_PACKAGE = '@deepseek-ai/dsh-lsp-stdio';
const UNMATCHED = '__unmatched__';
const HOME = homedir();

// Display form only: collapse the home directory prefix to "~" everywhere in
// rendered paths. Matching and file checks keep the raw configured paths.
function shorten(text) {
  if (typeof text !== 'string' || HOME.length <= 1) return text;
  return text.split(HOME + '/').join('~/');
}

export const inject = ['webServer', 'subprocess', 'configEditor'];

function extensionOf(filePath) {
  const base = String(filePath).split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

function needlesFor(command) {
  const base = String(command).split('/').pop() || String(command);
  const set = new Set([String(command), base]);
  const stripped = base.match(/^(.+?)-lang(server)?$/);
  if (stripped) set.add(stripped[1]);
  return [...set].filter(needle => needle.length > 3);
}

export function apply(ctx) {
  const startedAt = Date.now();
  const usage = new Map();
  const bucket = id => {
    let u = usage.get(id);
    if (!u) { u = { total: 0, errors: 0, ops: {}, lastUsed: 0 }; usage.set(id, u); }
    return u;
  };

  const serversConfig = () => {
    try {
      const editor = ctx.configEditor;
      if (!editor) return null;
      const row = editor.configuration().find(r => {
        const entry = r.entry || {};
        return entry.name === LSP_PACKAGE || String(entry.id || '').includes('lsp-stdio');
      });
      if (!row) return null;
      const merged = { ...row.inherited, ...row.override };
      return merged.servers && typeof merged.servers === 'object' ? merged.servers : null;
    } catch (_) { return null; }
  };

  async function listProcesses() {
    if (!ctx.subprocess) return null;
    const handle = ctx.subprocess.spawn({
      argv: ['/bin/ps', '-axo', 'pid=,command='],
      cwd: '/',
      stdio: { stdin: 'ignore', stdout: { maxBytes: 1 << 20 }, stderr: { maxBytes: 65536 } },
      graceMs: 2000,
    });
    const outcome = await handle.done.catch(() => null);
    if (!outcome) return null;
    const text = handle.collected.stdout ? handle.collected.stdout.readFrom(0).text : '';
    const rows = [];
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const space = trimmed.indexOf(' ');
      if (space <= 0) continue;
      rows.push({ pid: trimmed.slice(0, space), command: trimmed.slice(space + 1) });
    }
    return rows;
  }

  function binaryOk(command) {
    try { accessSync(command, constants.X_OK); return true; } catch (_) { return false; }
  }

  function matchProcess(processes, command) {
    if (!processes) return null;
    for (const needle of needlesFor(command)) {
      // The full configured path matches as a plain substring; a bare name needs
      // separator boundaries, so "ngserver" cannot match inside "langserver".
      const boundary = new RegExp('(^|[ /])' + String(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([ /]|$)');
      const hit = processes.find(p => needle === command ? p.command.includes(needle) : boundary.test(p.command));
      if (hit) return hit;
    }
    return null;
  }

  async function snapshot() {
    const servers = serversConfig();
    const processes = await listProcesses().catch(() => null);
    const rows = [];
    if (servers) {
      for (const [id, server] of Object.entries(servers)) {
        const command = String(server.command || '');
        const hit = matchProcess(processes, command);
        const state = !processes ? 'unknown' : hit ? 'running' : (command && binaryOk(command) ? 'ready' : 'missing');
        rows.push({
          id,
          command: shorten(command),
          args: shorten(Array.isArray(server.args) ? server.args.join(' ') : ''),
          extensions: Object.keys(server.extensionToLanguage || {}),
          state,
          pid: hit ? hit.pid : null,
          processCommand: shorten(hit ? hit.command : ''),
          usage: usage.get(id) || { total: 0, errors: 0, ops: {}, lastUsed: 0 },
        });
      }
    }
    return {
      ok: true,
      lspMounted: !!servers,
      startedAt,
      generatedAt: Date.now(),
      unmatched: usage.get(UNMATCHED) || { total: 0, errors: 0, ops: {}, lastUsed: 0 },
      servers: rows,
    };
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/lsp-status',
    auth: 'required',
    async handler(req, res) {
      try {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(await snapshot()));
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String((error && error.message) || error) }));
      }
    },
  }), 'lspstatus: route');

  ctx.effect(() => ctx.on('tools/result', (exec, result) => {
    try {
      if (!exec || exec.name !== 'lsp') return;
      const args = (exec.arguments && typeof exec.arguments === 'object') ? exec.arguments : {};
      const operation = String(args.operation || '');
      const servers = serversConfig();
      let id = UNMATCHED;
      if (servers) {
        const ext = extensionOf(args.file_path || '');
        for (const [serverId, server] of Object.entries(servers)) {
          if (server.extensionToLanguage && Object.prototype.hasOwnProperty.call(server.extensionToLanguage, ext)) { id = serverId; break; }
        }
      }
      const u = bucket(id);
      u.total += 1;
      if (result && result.isError) u.errors += 1;
      if (operation) u.ops[operation] = (u.ops[operation] || 0) + 1;
      u.lastUsed = Date.now();
    } catch (_) {}
  }), 'lspstatus: usage');
}
