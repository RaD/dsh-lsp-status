window.__ModuleLoader__.load({
  id: '@local/lspstatus',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_ID = 'lspstatus';
    const ENDPOINT = '/api/lsp-status';

    const STATE_LABEL = {
      running: 'работает',
      ready: 'не запускался',
      missing: 'не найден',
      unknown: 'неизвестно',
    };

    const fmt = n => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(n || 0);
    const time = t => t ? new Date(t).toLocaleTimeString() : '—';

    function Icon() {
      return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 5, rx: 1.5 }), h('rect', { x: 3, y: 15, width: 18, height: 5, rx: 1.5 }),
        h('path', { d: 'M7 6.5h.01M7 17.5h.01' }), h('path', { d: 'M12 9v6' }));
    }

    function StateChip({ state, processCommand }) {
      return h('span', { className: 'ls-chip ls-chip-' + state, title: processCommand || undefined },
        h('i', { className: 'ls-dot' }), STATE_LABEL[state] || state);
    }

    function StatCard({ label, accent, big, meta }) {
      return h('div', { className: 'ls-card' + (accent ? ' ls-card-accent' : '') },
        h('div', { className: 'ls-card-label' }, label),
        h('div', { className: 'ls-card-value' }, big),
        h('div', { className: 'ls-card-meta' }, meta));
    }

    function Chip({ tone, children }) {
      return h('span', { className: 'ls-tag ls-tag-' + tone }, children);
    }

    function Page({ data, onRefresh }) {
      const health = data.health || {};
      const warnings = health.warnings || [];
      const servers = data.servers || [];
      const running = servers.filter(s => s.state === 'running').length;
      const broken = servers.filter(s => s.state === 'missing').length;
      const ready = servers.length - running - broken;
      const sumSide = side => ({
        total: servers.reduce((sum, s) => sum + ((s.usage && s.usage[side] && s.usage[side].total) || 0), 0) + ((data.unmatched && data.unmatched[side] && data.unmatched[side].total) || 0),
        errors: servers.reduce((sum, s) => sum + ((s.usage && s.usage[side] && s.usage[side].errors) || 0), 0) + ((data.unmatched && data.unmatched[side] && data.unmatched[side].errors) || 0),
        lastUsed: Math.max(0, ...servers.map(s => (s.usage && s.usage[side] && s.usage[side].lastUsed) || 0), (data.unmatched && data.unmatched[side] && data.unmatched[side].lastUsed) || 0),
      });
      const today = sumSide('today');
      const all = sumSide('all');

      const body = servers.length ? servers.map(s => {
        const ut = (s.usage && s.usage.today) || { total: 0, errors: 0, ops: {}, lastUsed: 0 };
        const ua = (s.usage && s.usage.all) || ut;
        const launch = s.command + (s.args ? ' ' + s.args : '');
        const ops = Object.entries(ut.ops).map(([op, n]) => op + ': ' + n).join(' · ');
        return h('tr', { key: s.id },
          h('td', { className: 'ls-server' }, h('span', { className: 'ls-hover-cell', title: s.id }, h('span', { className: 'ls-clip' }, s.id))),
          h('td', null, h(StateChip, { state: s.state, processCommand: s.processCommand })),
          h('td', { className: 'ls-launch' }, h('span', { className: 'ls-hover-cell', title: launch }, h('span', { className: 'ls-clip' }, launch))),
          h('td', { className: 'ls-ext' }, h('span', { className: 'ls-hover-cell', title: s.extensions.join(' ') }, h('span', { className: 'ls-clip' }, s.extensions.join(' ')))),
          h('td', { className: 'ls-parrot', title: (ops ? 'Сегодня: ' + ops + ' · ' : '') + 'всего: ' + fmt(ua.total) },
            fmt(ut.total), h('small', { className: 'ls-sub' }, ' / ' + fmt(ua.total))),
          h('td', { className: 'ls-errors', title: 'всего ошибок: ' + fmt(ua.errors) }, ut.errors ? fmt(ut.errors) : '—'),
          h('td', { className: 'ls-last' }, time(ua.lastUsed)));
      }) : h('tr', null, h('td', { colSpan: 7, className: 'ls-empty' },
        data.lspMounted ? 'Серверы не настроены' : 'Плагин @deepseek-ai/dsh-lsp-stdio не смонтирован — LSP-навигация выключена'));

      return h('div', { className: 'ls-page' },
        h('div', { className: 'ls-hero' },
          h('div', null,
            h('div', { className: 'ls-eyebrow' }, 'СОСТОЯНИЕ ЯЗЫКОВЫХ СЕРВЕРОВ'),
            h('h1', null, 'LSP статус'),
            h('p', null, 'Живость процессов, пути запуска и использование в попугаях')),
          h('button', { className: 'ls-btn', onClick: onRefresh }, '↻  Обновить')),
        warnings.length ? h('div', { className: 'ls-banner' },
          warnings.map((w, i) => h('div', { key: i, className: 'ls-banner-line' }, '⚠ ' + w)),
          health.repair ? h('code', { className: 'ls-repair' }, health.repair) : null,
          h('div', { className: 'ls-banner-hint' }, 'Выполни команду один раз, затем set_plugin include:lsp-stdio enabled: true (или перезапуск DSH).')) : null,
        h('div', { className: 'ls-cards' },
          h(StatCard, {
            label: 'Состояние', accent: true, big: servers.length ? running + ' / ' + servers.length : '—',
            meta: [
              running ? h(Chip, { key: 'r', tone: 'success' }, running + ' работает') : null,
              ready ? h(Chip, { key: 's', tone: 'idle' }, ready + ' не запускалось') : null,
              broken ? h(Chip, { key: 'b', tone: 'error' }, broken + ' не найдено') : null,
            ].filter(Boolean),
          }),
          h(StatCard, {
            label: 'Сегодня', big: fmt(today.total) + ' 🦜',
            meta: [
              h('span', { key: 'e', className: 'ls-meta-text' }, 'ошибок: ' + fmt(today.errors)),
              h('span', { key: 'u', className: 'ls-meta-text' }, 'без провайдера: ' + fmt((data.unmatched && data.unmatched.today && data.unmatched.today.total) || 0)),
              h('span', { key: 'p', className: 'ls-meta-text' }, 'доля LSP: ' + ((data.activity && data.activity.today && data.activity.today.pct !== null && data.activity.today.pct !== undefined) ? data.activity.today.pct + '%' : '—')),
              h('span', { key: 'l', className: 'ls-meta-text' }, 'последний вызов: ' + time(today.lastUsed)),
            ],
          }),
          h(StatCard, {
            label: 'За всё время', big: fmt(all.total),
            meta: [
              h('span', { key: 'e', className: 'ls-meta-text' }, 'ошибок: ' + fmt(all.errors)),
              h('span', { key: 'u', className: 'ls-meta-text' }, 'без провайдера: ' + fmt((data.unmatched && data.unmatched.all && data.unmatched.all.total) || 0)),
              h('span', { key: 'l', className: 'ls-meta-text' }, 'последний вызов: ' + time(all.lastUsed)),
            ],
          })),
        h('section', { className: 'ls-panel' },
          h('div', { className: 'ls-heading' },
            h('div', null, h('h2', null, 'Серверы'), h('span', null, servers.length + ' настроено')),
            h('div', { className: 'ls-legend' }, 'счётчики — с ' + time(data.startedAt))),
          h('div', { className: 'ls-table-wrap' },
            h('table', null,
              h('thead', null, h('tr', null, ['Сервер', 'Статус', 'Запуск', 'Расширения', 'Попугаи', 'Ошибки', 'Последний вызов'].map(x => h('th', { key: x }, x)))),
              h('tbody', null, body))),
          h('div', { className: 'ls-foot' },
            'Статистика по дням хранится в state.json рядом с плагином и переживает перезапуски. Вызовы lsp по файлам без подходящего провайдера попадают в «без провайдера».',
            (!warnings.length && health.dshVersion && health.lspVersions)
              ? h('div', { className: 'ls-foot-ok' }, '✓ LSP-пакеты ' + (health.lspVersions['@deepseek-ai/dsh-lsp-stdio'] || '?') + ' соответствуют DSH ' + health.dshVersion)
              : null)));
    }

    const css = `
.ls-page{height:100%;overflow:auto;box-sizing:border-box;padding:38px 44px 56px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:14px/1.45 system-ui,-apple-system,sans-serif}
.ls-page *{box-sizing:border-box}
.ls-hero{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-bottom:28px}
.ls-eyebrow{font-size:11px;letter-spacing:.16em;font-weight:700;color:var(--dsw-alias-brand-primary);margin-bottom:10px}
.ls-hero h1{font-size:32px;line-height:1.1;margin:0 0 8px;letter-spacing:-.035em}
.ls-hero p{margin:0;font-size:15px;color:var(--dsw-alias-label-secondary)}
.ls-btn{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:10px;padding:9px 16px;font:inherit;cursor:pointer;transition:border-color .15s,background .15s}
.ls-btn:hover{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-1))}
.ls-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-bottom:20px}
.ls-sub{color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:400;font-variant-numeric:tabular-nums}
.ls-card{position:relative;overflow:hidden;padding:22px 24px;border-radius:16px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1)}
.ls-card-accent{background:linear-gradient(135deg,var(--dsw-alias-bg-layer-1) 30%,color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,var(--dsw-alias-bg-layer-1)));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1))}
.ls-card-label{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.ls-card-value{font-size:34px;font-weight:700;letter-spacing:-.03em;margin:8px 0 14px}
.ls-card-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:14px}
.ls-tag{padding:3px 10px;border-radius:99px;font-size:12px;font-weight:600}
.ls-tag-success{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}
.ls-tag-idle{color:var(--dsw-alias-state-idle-primary);background:color-mix(in srgb,var(--dsw-alias-state-idle-primary) 14%,transparent)}
.ls-tag-error{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent)}
.ls-meta-text{color:var(--dsw-alias-label-secondary);font-size:12.5px}
.ls-panel{margin-bottom:20px;border-radius:16px;overflow:hidden;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1)}
.ls-heading{display:flex;justify-content:space-between;align-items:center;padding:18px 22px}
.ls-heading h2{margin:0 0 3px;font-size:17px;letter-spacing:-.01em}
.ls-heading span{color:var(--dsw-alias-label-secondary);font-size:12.5px}
.ls-legend{font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.ls-table-wrap{overflow:auto}
.ls-table-wrap table{width:100%;min-width:900px;border-collapse:collapse}
.ls-table-wrap th,.ls-table-wrap td{padding:13px 16px;text-align:left;white-space:nowrap;border-top:1px solid var(--dsw-alias-border-l1)}
.ls-table-wrap th{font-size:11px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent)}
.ls-table-wrap tbody tr{transition:background .12s}
.ls-table-wrap tbody tr:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,transparent)}
.ls-server{max-width:160px;font-weight:600}
.ls-launch{max-width:300px;color:var(--dsw-alias-label-secondary)}
.ls-ext{max-width:170px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ls-parrot{font-weight:700;font-variant-numeric:tabular-nums}
.ls-errors{color:var(--dsw-alias-state-error-primary);font-variant-numeric:tabular-nums}
.ls-last{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ls-chip{display:inline-flex;align-items:center;gap:7px;padding:4px 12px;border-radius:99px;font-size:12px;font-weight:600}
.ls-dot{display:inline-block;width:8px;height:8px;border-radius:50%}
.ls-chip-running{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}
.ls-chip-running .ls-dot{background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 20%,transparent)}
.ls-chip-ready{color:var(--dsw-alias-state-idle-primary);background:color-mix(in srgb,var(--dsw-alias-state-idle-primary) 12%,transparent)}
.ls-chip-ready .ls-dot{background:var(--dsw-alias-state-idle-primary)}
.ls-chip-missing{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent)}
.ls-chip-missing .ls-dot{background:var(--dsw-alias-state-error-primary)}
.ls-chip-unknown{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent)}
.ls-chip-unknown .ls-dot{background:var(--dsw-alias-state-warn-primary)}
.ls-hover-cell{position:relative;display:block;max-width:100%;cursor:help}.ls-clip{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ls-hover-cell:hover{z-index:50}.ls-hover-cell:hover::after{content:attr(title);position:absolute;left:-8px;top:calc(100% + 6px);z-index:50;max-width:420px;min-width:max-content;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);white-space:normal;font-weight:400;font-size:12px;line-height:1.35;pointer-events:none;opacity:0;animation:ls-tooltip-in .12s ease .55s forwards}@keyframes ls-tooltip-in{to{opacity:1}}
.ls-empty{text-align:center!important;padding:44px!important;color:var(--dsw-alias-label-secondary)}
.ls-foot{padding:14px 22px 18px;font-size:12px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l1)}
.ls-banner{margin-bottom:20px;padding:16px 20px;border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-layer-1));border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1));color:var(--dsw-alias-label-primary);font-size:13px}
.ls-banner-line{margin:2px 0;font-weight:600}
.ls-repair{display:block;margin-top:10px;padding:9px 12px;border-radius:8px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;white-space:nowrap;overflow:auto;color:var(--dsw-alias-label-primary)}
.ls-banner-hint{margin-top:8px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.ls-foot-ok{margin-top:6px;color:var(--dsw-alias-state-success-primary);font-weight:600}
@media(max-width:860px){.ls-page{padding:24px 18px}.ls-cards{grid-template-columns:1fr}}
`;

    return {
      name: '@local/lspstatus',
      inject: ['slots', 'locale'],
      apply(ctx) {
        const styleTag = document.createElement('style');
        styleTag.setAttribute('data-plugin', '@local/lspstatus');
        styleTag.textContent = css;
        document.head.appendChild(styleTag);
        ctx.effect(() => () => styleTag.remove(), 'lspstatus: styles');

        let current = { ok: false, lspMounted: true, servers: [], unmatched: { total: 0 }, startedAt: Date.now() };
        const listeners = new Set();
        const notify = () => listeners.forEach(fn => fn());

        const refresh = async () => {
          try {
            const res = await fetch(ENDPOINT, { headers: { accept: 'application/json' } });
            if (res.ok) current = await res.json();
          } catch (_) {}
          notify();
        };
        refresh();

        const View = () => {
          const [, redraw] = React.useState(0);
          React.useEffect(() => { listeners.add(redraw); return () => listeners.delete(redraw); }, []);
          return h(Page, { data: current, onRefresh: refresh });
        };

        ctx.effect(() => {
          const timer = setInterval(refresh, 5000);
          return () => clearInterval(timer);
        }, 'lspstatus: poll');

        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 21, label: () => 'LSP статус' }, Icon)), 'lspstatus: sidebar');
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID }, View)), 'lspstatus: panel');
      },
    };
  },
});
