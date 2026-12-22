import { accessSync, constants, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const LSP_PACKAGE = '@deepseek-ai/dsh-lsp-stdio';
const UNMATCHED = '__unmatched__';
const HOME = homedir();
const STATE_PATH = fileURLToPath(new URL('./state.json', import.meta.url));

// Display form only: collapse the home directory prefix to "~" everywhere in
// rendered paths. Matching and file checks keep the raw configured paths.
function shorten(text) {
  if (typeof text !== 'string' || HOME.length <= 1) return text;
  return text.split(HOME + '/').join('~/');
}

const emptyBucket = () => ({ total: 0, errors: 0, ops: {}, lastUsed: 0 });

function todayKey() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

  // Durable per-day usage, persisted beside the package:
  // { days: { 'YYYY-MM-DD': { servers: { <id>: bucket }, unmatched: bucket } } }
  let state = { days: {} };
  try {
    const loaded = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    if (loaded && typeof loaded === 'object' && loaded.days && typeof loaded.days === 'object') state = loaded;
  } catch (_) {}

  const persist = () => {
    try { writeFileSync(STATE_PATH, JSON.stringify(state)); } catch (_) {}
  };

  const dayData = key => {
    let day = state.days[key];
    if (!day || typeof day !== 'object') { day = { servers: {}, unmatched: emptyBucket() }; state.days[key] = day; }
    if (!day.servers || typeof day.servers !== 'object') day.servers = {};
    if (!day.unmatched || typeof day.unmatched !== 'object') day.unmatched = emptyBucket();
    return day;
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

  function bucketSum(id) {
    const sum = emptyBucket();
    for (const day of Object.values(state.days)) {
      const b = id === UNMATCHED ? day.unmatched : day.servers && day.servers[id];
      if (!b) continue;
      sum.total += b.total || 0;
      sum.errors += b.errors || 0;
      for (const [op, n] of Object.entries(b.ops || {})) sum.ops[op] = (sum.ops[op] || 0) + n;
      if ((b.lastUsed || 0) > sum.lastUsed) sum.lastUsed = b.lastUsed;
    }
    return sum;
  }

  const bucketFor = (dayObj, id) => (id === UNMATCHED ? dayObj.unmatched : dayObj.servers[id]) || emptyBucket();

  async function snapshot() {
    const servers = serversConfig();
    const processes = await listProcesses().catch(() => null);
    const day = todayKey();
    const todayData = dayData(day);
    const rows = [];
    if (servers) {
      for (const [id, server] of Object.entries(servers)) {
        const command = String(server.command || '');
        const hit = matchProcess(processes, command);
        const state2 = !processes ? 'unknown' : hit ? 'running' : (command && binaryOk(command) ? 'ready' : 'missing');
        rows.push({
          id,
          command: shorten(command),
          args: shorten(Array.isArray(server.args) ? server.args.join(' ') : ''),
          extensions: Object.keys(server.extensionToLanguage || {}),
          state: state2,
          pid: hit ? hit.pid : null,
          processCommand: shorten(hit ? hit.command : ''),
          usage: { today: bucketFor(todayData, id), all: bucketSum(id) },
        });
      }
    }
    return {
      ok: true,
      lspMounted: !!servers,
      startedAt,
      generatedAt: Date.now(),
      day,
      unmatched: { today: bucketFor(todayData, UNMATCHED), all: bucketSum(UNMATCHED) },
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
      const dayObj = dayData(todayKey());
      const bucket = id === UNMATCHED ? dayObj.unmatched : (dayObj.servers[id] = dayObj.servers[id] || emptyBucket());
      bucket.total += 1;
      if (result && result.isError) bucket.errors += 1;
      if (operation) bucket.ops[operation] = (bucket.ops[operation] || 0) + 1;
      bucket.lastUsed = Date.now();
      persist();
    } catch (_) {}
  }), 'lspstatus: usage');
}
