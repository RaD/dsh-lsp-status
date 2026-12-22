import { accessSync, constants, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const LSP_PACKAGE = '@deepseek-ai/dsh-lsp-stdio';
const UNMATCHED = '__unmatched__';
const LSP_PIN_PACKAGES = ['@deepseek-ai/dsh-lsp', '@deepseek-ai/dsh-lsp-stdio', '@deepseek-ai/dsh-tool-lsp'];
const LSP_RUNTIME_PACKAGES = ['@deepseek-ai/dsh-error', '@deepseek-ai/dsh-fs', '@deepseek-ai/dsh-timeout', '@deepseek-ai/dsh-tools'];
const HOME = homedir();
const STATE_PATH = fileURLToPath(new URL('./state.json', import.meta.url));

// Display form only: collapse the home directory prefix to "~" everywhere in
// rendered paths. Matching and file checks keep the raw configured paths.
function shorten(text) {
  if (typeof text !== 'string' || HOME.length <= 1) return text;
  return text.split(HOME + '/').join('~/');
}

const emptyBucket = () => ({ total: 0, errors: 0, ops: {}, lastUsed: 0 });

function readJsonSafe(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (_) { return null; }
}

// Compare the running DSH release (installation anchor package.json) with the
// profile-installed LSP package versions (profile node_modules) — catches a
// DSH update before it breaks the pinned entries on next composition.
function detectHealth(editor, dshAnchorPath, profileDir) {
  const dsh = dshAnchorPath ? readJsonSafe(dshAnchorPath) : null;
  const dshVersion = dsh && dsh.version ? String(dsh.version) : null;
  const lspVersions = {};
  for (const name of LSP_PIN_PACKAGES) {
    const pkg = profileDir ? readJsonSafe(profileDir + '/node_modules/' + name + '/package.json') : null;
    lspVersions[name] = pkg && pkg.version ? String(pkg.version) : null;
  }
  const warnings = [];
  const missing = LSP_PIN_PACKAGES.filter(name => !lspVersions[name]);
  if (missing.length) warnings.push('Не установлены пакеты: ' + missing.join(', '));
  if (dshVersion && !missing.length) {
    const off = LSP_PIN_PACKAGES.filter(name => lspVersions[name] !== dshVersion);
    if (off.length) warnings.push('Версии LSP-пакетов (' + [...new Set(LSP_PIN_PACKAGES.map(name => lspVersions[name]))].join(', ') + ') не совпадают с рантаймом DSH (' + dshVersion + ') — обнови их под новую версию');
  }
  for (const name of LSP_RUNTIME_PACKAGES) {
    const pkg = profileDir ? readJsonSafe(profileDir + '/node_modules/' + name + '/package.json') : null;
    const version = pkg && pkg.version ? String(pkg.version) : null;
    if (dshVersion && version && version !== dshVersion) warnings.push('Runtime-зависимость ' + name + ' ' + version + ' не совпадает с DSH ' + dshVersion);
  }
  let providerMounted = null;
  try {
    providerMounted = !!(editor && editor.entries().some(entry => {
      const row = entry || {};
      return row.name === LSP_PACKAGE || String(row.id || '').includes('lsp-stdio');
    }));
    if (providerMounted === false) warnings.push('Провайдер @deepseek-ai/dsh-lsp-stdio не активен в композиции — LSP-вызовы вернут LSP_UNAVAILABLE');
  } catch (_) {}
  const repair = dshVersion
    ? 'cd ~/.dsh/profiles/desktop && pnpm add ' + LSP_PIN_PACKAGES.concat(LSP_RUNTIME_PACKAGES).map(name => name + '@' + dshVersion).join(' ')
    : null;
  return { dshVersion, lspVersions, providerMounted, warnings, repair };
}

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
  const dshAnchorPath = (process.resourcesPath ? process.resourcesPath + '/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json' : null)
    || (process.env.DSH_INSTALL_DIR ? process.env.DSH_INSTALL_DIR + '/package.json' : null);

  // The harness injects DSH_PROFILE_DIR into shell calls but not into its own
  // process env, so the profile directory is probed through one subprocess.
  let profileDirCache = process.env.DSH_PROFILE_DIR || null;
  let profileDirProbe = null;
  const getProfileDir = () => {
    if (profileDirCache) return Promise.resolve(profileDirCache);
    if (!ctx.subprocess) return Promise.resolve(null);
    if (!profileDirProbe) {
      profileDirProbe = (async () => {
        const handle = ctx.subprocess.spawn({
          argv: ['/bin/sh', '-c', 'printf %s "$DSH_PROFILE_DIR"'],
          cwd: '/',
          stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 2048 } },
          graceMs: 2000,
        });
        await handle.done.catch(() => null);
        const text = handle.collected.stdout ? handle.collected.stdout.readFrom(0).text : '';
        profileDirCache = text || null;
        return profileDirCache;
      })().catch(() => null);
    }
    return profileDirProbe;
  };
  const scanProfileDir = () => {
    try {
      const base = HOME + '/.dsh/profiles';
      for (const name of readdirSync(base)) {
        const candidate = base + '/' + name;
        if (readJsonSafe(candidate + '/node_modules/@deepseek-ai/dsh-lsp-stdio/package.json')) return candidate;
      }
    } catch (_) {}
    return null;
  };
  const resolveProfileDir = async () => {
    if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR;
    const probed = await getProfileDir();
    if (probed) return probed;
    return scanProfileDir();
  };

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
    if (!day || typeof day !== 'object') { day = { servers: {}, unmatched: emptyBucket(), tools: { total: 0 } }; state.days[key] = day; }
    if (!day.servers || typeof day.servers !== 'object') day.servers = {};
    if (!day.unmatched || typeof day.unmatched !== 'object') day.unmatched = emptyBucket();
    if (!day.tools || typeof day.tools !== 'object') day.tools = { total: 0 };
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

  // Share of lsp calls among all tool calls — the "LSP activity" percentage.
  function activityFor(dayObj) {
    const lsp = (dayObj.unmatched ? dayObj.unmatched.total : 0)
      + Object.values(dayObj.servers || {}).reduce((sum, b) => sum + ((b && b.total) || 0), 0);
    const tools = (dayObj.tools && dayObj.tools.total) || 0;
    return { lsp, tools, pct: tools > 0 ? Math.round((lsp / tools) * 100) : null };
  }

  async function snapshot() {
    const servers = serversConfig();
    const processes = await listProcesses().catch(() => null);
    const profileDir = await resolveProfileDir();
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
      health: detectHealth(ctx.configEditor, dshAnchorPath, profileDir),
      activity: { today: activityFor(todayData), all: (() => {
        let lsp = 0, tools = 0;
        for (const day of Object.values(state.days)) {
          const a = activityFor(day);
          lsp += a.lsp; tools += a.tools;
        }
        return { lsp, tools, pct: tools > 0 ? Math.round((lsp / tools) * 100) : null };
      })() },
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
      if (!exec) return;
      const dayObj = dayData(todayKey());
      dayObj.tools = dayObj.tools || { total: 0 };
      dayObj.tools.total += 1;
      if (exec.name !== 'lsp') { persist(); return; }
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
      const bucket = id === UNMATCHED ? dayObj.unmatched : (dayObj.servers[id] = dayObj.servers[id] || emptyBucket());
      bucket.total += 1;
      if (result && result.isError) bucket.errors += 1;
      if (operation) bucket.ops[operation] = (bucket.ops[operation] || 0) + 1;
      bucket.lastUsed = Date.now();
      persist();
    } catch (_) {}
  }), 'lspstatus: usage');

}
