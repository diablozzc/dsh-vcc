// dsh-vcc — the composer menu and the compaction history panel.
//
// Two faces of one bundle. In `conversation.composer.dock` sits a small
// control: the compaction behaviour of this session, one click away from
// changing it. The panel is a sidebar-right page tab: the Compaction timeline,
// Summary browsing, and a Recall search over the compacted history.
//
// The dock renders with empty props and is session-scoped, so the session is
// resolved from the client services rather than from the component's arguments.
// The click executes the command through the same host transaction the composer
// uses (`commands.execute`), which means the handler runs for real: no draft to
// re-type, no clipboard detour.
//
// The panel reads the Host-side projections `dsh-vcc-timeline` and
// `dsh-vcc-recall` through the session-scoped `useProjection` prop, so it
// re-renders when a Summary lands or a Recall result is appended — no polling,
// no local mirror of host state.
window.__ModuleLoader__.load({
  id: 'dsh-vcc',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // The panel's page-tab identity and the projection keys it reads. These
    // mirror the Host-side constants (`lib/timeline-projection.js`,
    // `lib/recall-projection.js`); a client bundle cannot import Host code, so
    // the strings are repeated here on purpose — the projections' tests pin
    // the Host side, and a rename there must be matched here.
    const PANEL_TAB_ID = 'dsh-vcc';
    const PANEL_TAB_KIND = 'dsh-vcc';
    const TIMELINE_PROJECTION_KEY = 'dsh-vcc-timeline';
    const RECALL_PROJECTION_KEY = 'dsh-vcc-recall';

    const TEXT = {
      zh: {
        label: '压缩',
        title: 'dsh-vcc 压缩设置（仅此会话）',
        manual: '手动 —— 只用 /dsh-vcc',
        auto: '自动 —— 上下文将满时自己压',
        auto75: '自动 · 阈值 0.75',
        keep2: '保留最近 2 个用户回合',
        reset: '恢复默认配置',
        done: '已应用',
        failed: '未能应用，请手动执行',
        panel: '压缩历史',
        timelineTitle: '压缩时间线',
        noCompactions: '还没有压缩记录。手动执行 /dsh-vcc，或开启自动模式等待上下文将满时自动压缩。',
        badgeManual: '手动',
        badgeAuto: '自动',
        tokens: '{before} → {after} tokens',
        keptTurns: '保留 {kept}/{total} 个用户回合',
        merged: '合并了上一份 Summary',
        fallback: '未保留 KeepTail，全部压缩',
        cut: '裁剪：{reason}',
        viewSummary: '查看 Summary',
        hideSummary: '收起 Summary',
        searchTitle: '搜索被压缩的历史',
        searchHint: 'Recall 按关键词、#N 或 range:12-40 找回被压缩移除的原文，结果显示在这里。',
        searchPlaceholder: '关键词、#N 或 range:12-40',
        search: '搜索',
        searching: '搜索中…',
        latestResult: '最近一次结果',
        resultCount: '{count} 条结果',
        noSession: '无法确定当前会话，压缩历史不可用。',
      },
      en: {
        label: 'Compact',
        title: 'dsh-vcc settings for this session',
        manual: 'Manual — only /dsh-vcc',
        auto: 'Auto — compact when context fills',
        auto75: 'Auto · threshold 0.75',
        keep2: 'Keep the last 2 user turns',
        reset: 'Back to the profile defaults',
        done: 'Applied',
        failed: 'Could not apply — run it manually',
        panel: 'Compaction history',
        timelineTitle: 'Compaction timeline',
        noCompactions: 'No compactions yet. Run /dsh-vcc manually, or enable auto mode and wait for the context to fill.',
        badgeManual: 'manual',
        badgeAuto: 'auto',
        tokens: '{before} → {after} tokens',
        keptTurns: '{kept} of {total} user turns kept',
        merged: 'merged the previous Summary',
        fallback: 'no KeepTail kept — everything was compacted',
        cut: 'cut: {reason}',
        viewSummary: 'View Summary',
        hideSummary: 'Hide Summary',
        searchTitle: 'Search compacted history',
        searchHint: 'Recall finds the original text a Compaction removed by keywords, #N, or range:12-40; results show up here.',
        searchPlaceholder: 'Keywords, #N, or range:12-40',
        search: 'Search',
        searching: 'Searching…',
        latestResult: 'Latest result',
        resultCount: '{count} results',
        noSession: 'Could not resolve the current session; compaction history is unavailable.',
      },
    };

    /**
     * Menu rows: the panel entry first (it opens the history tab rather than
     * applying a setting), then label plus the command line for each choice.
     */
    const ROWS = (t) => [
      { key: 'panel', label: t.panel, action: 'panel' },
      { key: 'manual', label: t.manual, line: '/vcc-config mode:manual' },
      { key: 'auto', label: t.auto, line: '/vcc-config mode:auto' },
      { key: 'auto75', label: t.auto75, line: '/vcc-config mode:auto threshold:0.75' },
      { key: 'keep2', label: t.keep2, line: '/vcc-config keep:2' },
      { key: 'reset', label: t.reset, line: '/vcc-config reset' },
    ];

    /** `{name}` substitution; a missing name renders empty rather than throwing. */
    const fmt = (template, vars) => String(template).replace(/\{(\w+)\}/g, (_whole, name) => {
      const value = vars?.[name];
      return value === undefined || value === null ? '' : String(value);
    });

    /** A count for display; anything not finite becomes an em dash. */
    const fmtNum = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '—');

    /** A timestamp for display; a missing time renders empty. */
    const fmtTime = (time) => {
      if (typeof time !== 'number' || !Number.isFinite(time)) return '';
      try {
        return new Date(time).toLocaleString();
      } catch {
        return '';
      }
    };

    /**
     * Resolve the active locale id.
     *
     * The harness locale snapshot carries the active language as `active` (a
     * plain string); the other spellings are tolerance, not assumptions. Read
     * per render, because the locale can change while the composer is mounted.
     */
    const localeIdOf = (ctx) => {
      const pick = (snapshot) => {
        if (typeof snapshot === 'string') return snapshot;
        if (snapshot === null || typeof snapshot !== 'object') return '';
        for (const key of ['active', 'id', 'locale', 'lang', 'current', 'currentId', 'currentLocale']) {
          const value = snapshot[key];
          if (typeof value === 'string' && value !== '') return value;
        }
        return '';
      };
      try {
        const locale = (typeof ctx?.get === 'function' ? ctx.get('locale') : undefined) ?? ctx?.locale;
        const fromService = pick(locale?.getLocale?.()) || pick(locale?.getSnapshot?.()) || pick(locale);
        if (fromService !== '') return fromService;
      } catch {
        // fall through
      }
      try {
        const fromDocument = pick(document?.documentElement?.lang);
        if (fromDocument !== '') return fromDocument;
      } catch {
        // no document in this host
      }
      try {
        const languages = navigator?.languages ?? [navigator?.language];
        const first = Array.isArray(languages) ? languages.find((entry) => typeof entry === 'string' && entry !== '') : '';
        if (typeof first === 'string' && first !== '') return first;
      } catch {
        // no navigator in this host
      }
      return '';
    };

    const strings = (ctx) => (String(localeIdOf(ctx)).toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en);

    const SESSION_ID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

    /** A session id the page already shows, for a slot that receives no props. */
    const sessionIdFromLocation = () => {
      try {
        const text = `${globalThis.location?.pathname ?? ''} ${globalThis.location?.search ?? ''} ${globalThis.location?.hash ?? ''}`;
        const found = SESSION_ID_RE.exec(text);
        return found === null ? '' : found[1];
      } catch {
        return '';
      }
    };

    /**
     * The session this menu acts on.
     *
     * Tried in order of authority: a slot prop (if a future harness starts
     * passing one), the sessions service for a session-scoped registration, then
     * the id the page URL already carries.
     */
    const resolveSession = (ctx, props) => {
      for (const candidate of [props?.session, props?.sessionId, props?.activeSessionId, props?.id]) {
        if (candidate === null || candidate === undefined) continue;
        if (typeof candidate === 'object' && typeof candidate.sessionId === 'string' && candidate.sessionId !== '') return candidate;
        if (typeof candidate === 'string' && candidate !== '') return { sessionId: candidate };
      }
      try {
        const sessions = (typeof ctx?.get === 'function' ? ctx.get('sessions') : undefined) ?? ctx?.sessions;
        const session = typeof sessions?.sessionOf === 'function' ? sessions.sessionOf(ctx) : undefined;
        if (session !== undefined && typeof session?.sessionId === 'string' && session.sessionId !== '') return session;
      } catch {
        // not a session-scoped context
      }
      const fromLocation = sessionIdFromLocation();
      return fromLocation === '' ? undefined : { sessionId: fromLocation };
    };

    /**
     * Run one command line for a session.
     *
     * `commandUi.execute` is the client face of the host's command transaction;
     * `ctx.remote.commands.execute` is the same call one layer down, used when
     * the face is not mounted. Returns false instead of throwing so the menu can
     * report a failed apply without a broken control.
     */
    const executeLine = async (ctx, session, line) => {
      const commandUi = (typeof ctx?.get === 'function' ? ctx.get('commandUi') : undefined) ?? ctx?.commandUi;
      if (commandUi !== undefined && typeof commandUi.execute === 'function') {
        await commandUi.execute(session, line);
        return true;
      }
      const remote = (typeof ctx?.get === 'function' ? ctx.get('remote') : undefined) ?? ctx?.remote;
      if (remote?.commands !== undefined && typeof remote.commands.execute === 'function') {
        await remote.commands.execute(session.sessionId, line, []);
        return true;
      }
      return false;
    };

    /**
     * Open the compaction history panel as a sidebar-right tab.
     *
     * A bare `openTab(kind)` opens the tab when it is closed and reveals (and
     * flashes) the existing one when it is open — the placement the composer
     * menu wants. `sidebarRight` is declared in the plugin's inject list, so
     * the service is wired by the time apply runs; the call stays wrapped so
     * a host without the right sidebar reports that the panel cannot open.
     * @returns true when the tab was placed.
     */
    const openPanel = (ctx) => {
      try {
        const sidebar = ctx?.sidebarRight;
        if (sidebar === undefined || typeof sidebar.openTab !== 'function') return false;
        sidebar.openTab(PANEL_TAB_KIND);
        return true;
      } catch {
        // no session adopted, or the tab type is not registered
        return false;
      }
    };

    const css = {
      root: 'position:relative;display:inline-flex;align-items:center;',
      button: [
        'appearance:none',
        'background:transparent',
        'border:1px solid color-mix(in srgb, currentColor 22%, transparent)',
        'border-radius:999px',
        'padding:2px 9px',
        'font:inherit',
        'font-size:11px',
        'line-height:1.6',
        'color:inherit',
        'opacity:.72',
        'cursor:pointer',
      ].join(';'),
      buttonOpen: 'opacity:1',
      menu: [
        'position:absolute',
        'bottom:calc(100% + 6px)',
        'left:0',
        'min-width:236px',
        'padding:4px',
        'border-radius:10px',
        'border:1px solid color-mix(in srgb, currentColor 18%, transparent)',
        'background:Canvas',
        'color:CanvasText',
        'box-shadow:0 8px 24px rgb(0 0 0 / 22%)',
        'z-index:30',
        'font-size:12px',
      ].join(';'),
      item: [
        'display:block',
        'width:100%',
        'text-align:left',
        'background:transparent',
        'border:0',
        'border-radius:7px',
        'padding:6px 8px',
        'font:inherit',
        'color:inherit',
        'cursor:pointer',
      ].join(';'),
      panel: [
        'display:flex',
        'flex-direction:column',
        'gap:14px',
        'height:100%',
        'overflow-y:auto',
        'padding:14px',
        'box-sizing:border-box',
        'font-size:12px',
        'color:CanvasText',
        'background:Canvas',
      ].join(';'),
      sectionTitle: ['margin:0', 'font-size:12px', 'font-weight:600', 'opacity:.75'].join(';'),
      empty: [
        'margin:0',
        'padding:10px 12px',
        'border:1px dashed color-mix(in srgb, currentColor 22%, transparent)',
        'border-radius:8px',
        'opacity:.65',
        'line-height:1.6',
      ].join(';'),
      timeline: ['display:flex', 'flex-direction:column', 'gap:8px'].join(';'),
      entry: [
        'border:1px solid color-mix(in srgb, currentColor 16%, transparent)',
        'border-radius:9px',
        'padding:9px 10px',
        'display:flex',
        'flex-direction:column',
        'gap:6px',
      ].join(';'),
      entryHead: ['display:flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px'].join(';'),
      time: ['opacity:.6', 'font-variant-numeric:tabular-nums', 'font-size:11px'].join(';'),
      badge: [
        'border:1px solid color-mix(in srgb, currentColor 20%, transparent)',
        'border-radius:999px',
        'padding:1px 7px',
        'font-size:11px',
        'line-height:1.5',
        'opacity:.8',
        'white-space:nowrap',
      ].join(';'),
      tokens: ['font-variant-numeric:tabular-nums', 'opacity:.85'].join(';'),
      kept: ['opacity:.7', 'font-size:11px'].join(';'),
      toggle: [
        'appearance:none',
        'background:transparent',
        'border:0',
        'padding:0',
        'font:inherit',
        'font-size:11px',
        'color:inherit',
        'opacity:.7',
        'cursor:pointer',
        'text-align:left',
        'text-decoration:underline dotted',
      ].join(';'),
      sections: ['display:flex', 'flex-wrap:wrap', 'gap:4px'].join(';'),
      summary: [
        'margin:0',
        'padding:8px',
        'border-radius:7px',
        'background:color-mix(in srgb, currentColor 6%, transparent)',
        'font:inherit',
        'font-size:11px',
        'line-height:1.55',
        'white-space:pre-wrap',
        'word-break:break-word',
        'max-height:260px',
        'overflow-y:auto',
      ].join(';'),
      searchForm: ['display:flex', 'flex-direction:column', 'gap:6px'].join(';'),
      searchRow: ['display:flex', 'gap:6px'].join(';'),
      input: [
        'flex:1',
        'min-width:0',
        'appearance:none',
        'border:1px solid color-mix(in srgb, currentColor 22%, transparent)',
        'border-radius:7px',
        'padding:4px 8px',
        'font:inherit',
        'font-size:12px',
        'color:inherit',
        'background:transparent',
      ].join(';'),
      searchButton: [
        'appearance:none',
        'border:1px solid color-mix(in srgb, currentColor 22%, transparent)',
        'border-radius:7px',
        'padding:4px 10px',
        'font:inherit',
        'font-size:12px',
        'color:inherit',
        'background:transparent',
        'cursor:pointer',
      ].join(';'),
      hint: ['margin:0', 'font-size:11px', 'opacity:.6', 'line-height:1.5'].join(';'),
      resultBox: ['display:flex', 'flex-direction:column', 'gap:5px'].join(';'),
      resultHead: ['display:flex', 'align-items:center', 'gap:6px', 'font-weight:600', 'font-size:11px', 'opacity:.8'].join(';'),
      result: [
        'margin:0',
        'padding:8px',
        'border-radius:7px',
        'border:1px solid color-mix(in srgb, currentColor 14%, transparent)',
        'font:inherit',
        'font-size:11px',
        'line-height:1.55',
        'white-space:pre-wrap',
        'word-break:break-word',
        'max-height:220px',
        'overflow-y:auto',
      ].join(';'),
    };

    /** `a:b;c:d` → style object, so the declarations above read as CSS. */
    const parseStyle = (text) => {
      const out = {};
      for (const declaration of String(text).split(';')) {
        const at = declaration.indexOf(':');
        if (at <= 0) continue;
        const key = declaration.slice(0, at).trim();
        const value = declaration.slice(at + 1).trim();
        if (key === '' || value === '') continue;
        out[key.startsWith('--') ? key : key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      }
      return out;
    };

    /** A one-glyph acknowledgement: no sentence, no layout shift. */
    const GLYPH = { idle: '', busy: '…', done: '\u2713', failed: '!' };

    function VccMenu(props) {
      const t = props.strings();
      const [open, setOpen] = React.useState(false);
      const [state, setState] = React.useState('idle');
      const rootRef = React.useRef(null);

      React.useEffect(() => {
        if (!open) return undefined;
        const onPointerDown = (event) => {
          const node = rootRef.current;
          if (node !== null && !node.contains(event.target)) setOpen(false);
        };
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('mousedown', onPointerDown, true);
        window.addEventListener('keydown', onKey);
        return () => {
          window.removeEventListener('mousedown', onPointerDown, true);
          window.removeEventListener('keydown', onKey);
        };
      }, [open]);

      React.useEffect(() => {
        if (state !== 'done' && state !== 'failed') return undefined;
        const timer = setTimeout(() => setState('idle'), 1400);
        return () => clearTimeout(timer);
      }, [state]);

      const apply = async (row) => {
        setOpen(false);
        if (row.action === 'panel') {
          // Opening the history tab is navigation, not a setting change: no
          // busy state, and a host without the sidebar simply does nothing.
          openPanel(props.ctx);
          return;
        }
        setState('busy');
        try {
          const session = resolveSession(props.ctx, props.slotProps);
          if (session === undefined) throw new Error('dsh-vcc: no session in scope for the composer menu');
          const ran = await executeLine(props.ctx, session, row.line);
          if (ran !== true) throw new Error('dsh-vcc: no command service reachable from the client');
          setState('done');
        } catch (error) {
          // Package-tagged: the reason stays discoverable without shouting at the user.
          try {
            console.error(`dsh-vcc: applying "${row.line}" failed`, error);
          } catch {
            // logging is best-effort
          }
          setState('failed');
        }
      };

      const children = [
        h('button', {
          key: 'trigger',
          type: 'button',
          title: state === 'failed' ? t.failed : t.title,
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          style: parseStyle(open ? `${css.button};${css.buttonOpen}` : css.button),
          onClick: () => {
            setState('idle');
            setOpen((value) => !value);
          },
        }, state === 'idle' ? t.label : `${t.label} ${GLYPH[state]}`),
      ];

      if (open) {
        children.push(
          h('div', {
            key: 'menu',
            role: 'menu',
            'aria-label': t.title,
            style: parseStyle(css.menu),
          }, ROWS(t).map((row) => h('button', {
            key: row.key,
            type: 'button',
            role: 'menuitem',
            style: parseStyle(css.item),
            onClick: () => { void apply(row); },
          }, row.label))),
        );
      }

      return h('div', { ref: rootRef, style: parseStyle(css.root) }, children);
    }

    /**
     * One Compaction on the timeline: the numbers first, the Summary on demand.
     *
     * Every field arrives normalized from the Host-side projection, so this
     * component only formats; the trigger badge, token counts, and kept-turns
     * line answer "what did that compaction do" without opening the transcript.
     */
    function EntryRow({ entry, t, expanded, onToggle }) {
      const trigger = entry.trigger === 'auto' ? t.badgeAuto : entry.trigger === 'manual' ? t.badgeManual : String(entry.trigger);
      const badges = [h('span', { key: 'trigger', style: parseStyle(css.badge) }, trigger)];
      if (entry.previousSummaryUsed === true) {
        badges.push(h('span', { key: 'merged', style: parseStyle(css.badge), title: t.merged }, t.merged));
      }
      if (entry.fallbackToAll === true) {
        badges.push(h('span', { key: 'fallback', style: parseStyle(css.badge), title: t.fallback }, t.fallback));
      }
      if (typeof entry.cutReason === 'string' && entry.cutReason !== '') {
        badges.push(h('span', { key: 'cut', style: parseStyle(css.badge) }, fmt(t.cut, { reason: entry.cutReason })));
      }

      const children = [
        h('div', { key: 'head', style: parseStyle(css.entryHead) },
          h('span', { style: parseStyle(css.time) }, fmtTime(entry.time)),
          badges,
          h('span', { style: parseStyle(css.tokens) }, fmt(t.tokens, { before: fmtNum(entry.tokensBefore), after: fmtNum(entry.tokensAfter) })),
          h('span', { style: parseStyle(css.kept) }, fmt(t.keptTurns, { kept: entry.keptUserTurns, total: entry.totalUserTurns })),
        ),
        h('button', {
          key: 'toggle',
          type: 'button',
          'aria-expanded': expanded ? 'true' : 'false',
          style: parseStyle(css.toggle),
          onClick: onToggle,
        }, expanded ? t.hideSummary : t.viewSummary),
      ];

      if (expanded) {
        if (Array.isArray(entry.sections) && entry.sections.length > 0) {
          children.push(h('div', { key: 'sections', style: parseStyle(css.sections) },
            entry.sections.map((section, index) => h('span', { key: `s${index}`, style: parseStyle(css.badge) }, section))));
        }
        children.push(h('pre', { key: 'summary', style: parseStyle(css.summary) }, typeof entry.summaryText === 'string' ? entry.summaryText : ''));
      }

      return h('div', { style: parseStyle(css.entry) }, children);
    }

    /**
     * The compaction history panel: a sidebar-right page tab.
     *
     * Both sections read Host-side projections through the session-scoped
     * `useProjection` prop, so the panel re-renders when a Summary lands or a
     * Recall result is appended — no polling, no local mirror of host state.
     * The Recall form runs the real `/vcc-recall` command through the same
     * host transaction the menu uses; the result appears here because the
     * command appends its answer to the session, and the projection watches it.
     */
    function VccPanel(props) {
      const t = props.strings();
      const { ctx, slotProps } = props;
      // The projection reads are hooks: they must run in a fixed order on every
      // render, so the fallback is a plain function rather than a skipped call.
      const read = typeof slotProps?.useProjection === 'function' ? slotProps.useProjection : () => null;
      const timeline = read(TIMELINE_PROJECTION_KEY) ?? null;
      const recall = read(RECALL_PROJECTION_KEY) ?? null;

      const [expandedSeq, setExpandedSeq] = React.useState(null);
      const [query, setQuery] = React.useState('');
      const [busy, setBusy] = React.useState(false);

      const session = resolveSession(ctx, slotProps);
      const sessionId = session === undefined ? '' : session.sessionId;
      if (sessionId === '') {
        return h('div', { style: parseStyle(css.panel) },
          h('p', { style: parseStyle(css.empty) }, t.noSession));
      }

      const entries = Array.isArray(timeline?.entries) ? timeline.entries : [];
      const latest = recall?.latest ?? null;
      const hasResult = latest !== null && typeof latest === 'object' && String(latest.text ?? '').trim() !== '';

      const submit = async (event) => {
        if (event !== null && typeof event.preventDefault === 'function') event.preventDefault();
        const q = query.trim();
        if (q === '' || busy) return;
        setBusy(true);
        try {
          await executeLine(ctx, { sessionId }, `/vcc-recall ${q}`);
        } catch (error) {
          // Package-tagged: the reason stays discoverable without shouting.
          try {
            console.error(`dsh-vcc: running "/vcc-recall ${q}" failed`, error);
          } catch {
            // logging is best-effort
          }
        }
        setBusy(false);
      };

      const children = [
        h('h3', { key: 'timeline-title', style: parseStyle(css.sectionTitle) }, t.timelineTitle),
      ];

      if (entries.length === 0) {
        children.push(h('p', { key: 'empty', style: parseStyle(css.empty) }, t.noCompactions));
      } else {
        // Newest first: the panel is a history, and the latest compaction is
        // the one the reader just triggered or just watched happen.
        children.push(h('div', { key: 'timeline', style: parseStyle(css.timeline) },
          entries.slice().reverse().map((entry) => h(EntryRow, {
            key: `entry-${entry.seq}`,
            entry,
            t,
            expanded: expandedSeq === entry.seq,
            onToggle: () => setExpandedSeq((current) => (current === entry.seq ? null : entry.seq)),
          }))));
      }

      children.push(
        h('h3', { key: 'search-title', style: parseStyle(css.sectionTitle) }, t.searchTitle),
        h('form', { key: 'search-form', style: parseStyle(css.searchForm), onSubmit: submit },
          h('div', { style: parseStyle(css.searchRow) },
            h('input', {
              type: 'text',
              value: query,
              placeholder: t.searchPlaceholder,
              'aria-label': t.searchTitle,
              style: parseStyle(css.input),
              disabled: busy,
              onChange: (event) => setQuery(event.target.value),
            }),
            h('button', { type: 'submit', style: parseStyle(css.searchButton), disabled: busy }, busy ? t.searching : t.search),
          ),
          h('p', { style: parseStyle(css.hint) }, t.searchHint),
        ),
      );

      if (hasResult) {
        const count = typeof recall?.count === 'number' && Number.isFinite(recall.count) ? recall.count : 0;
        children.push(h('div', { key: 'result-box', style: parseStyle(css.resultBox) },
          h('div', { style: parseStyle(css.resultHead) },
            h('span', {}, t.latestResult),
            count > 0 ? h('span', { style: parseStyle(css.badge) }, fmt(t.resultCount, { count })) : null,
          ),
          h('pre', { style: parseStyle(css.result) }, latest.text),
        ));
      }

      return h('div', { style: parseStyle(css.panel) }, children);
    }

    return {
      // The loader wires each declared service into this plugin's context and
      // parks the plugin until every name below is provided. Declaration is
      // also the only way a service becomes visible to `ctx.get`: an
      // undeclared name resolves to undefined and the plugin silently skips
      // whatever it guards — which is how the panel tab went missing once.
      // Every name is a service the base client bundles provide, so the
      // fallbacks elsewhere in this file only matter for a host without the
      // client UI at all.
      inject: ['slots', 'locale', 'sessions', 'remote', 'commandUi', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const stringsNow = () => strings(ctx);

        // The composer dock cell. The nested shape is the official one: inject
        // waits for the slot declaration, then registers the cell as an effect
        // that disposes with the declaration.
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-vcc-menu',
          order: 5,
        }, (slotProps) => h(VccMenu, { strings: stringsNow, ctx, slotProps })));

        // The history panel is a sidebar-right page tab. `sidebarRightTabs`
        // is declared above, so the service is wired by the time apply runs;
        // the effect wrapper disposes the registration on unload. The title
        // is a thunk, so a language change needs no re-registration.
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PANEL_TAB_ID,
          kind: PANEL_TAB_KIND,
          title: () => stringsNow().panel,
        }), 'dsh-vcc: panel tab');

        // The pane body for that tab, keyed by the tab definition id — the
        // key the pane renders against (`entryKey: definition?.id ?? kind`).
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: PANEL_TAB_ID,
        }, (slotProps) => h(VccPanel, { strings: stringsNow, ctx, slotProps })));
      },
    };
  },
});
