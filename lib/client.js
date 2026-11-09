// dsh-vcc — the menu under the composer.
//
// A small control in `conversation.composer.dock`: the compaction behaviour of
// this session, one click away from changing it.
//
// The dock renders with empty props and is session-scoped, so the session is
// resolved from the client services rather than from the component's arguments.
// The click executes the command through the same host transaction the composer
// uses (`commands.execute`), which means the handler runs for real: no draft to
// re-type, no clipboard detour.
window.__ModuleLoader__.load({
  id: 'dsh-vcc',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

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
      },
    };

    /** Menu rows: label plus the command line that expresses the choice. */
    const ROWS = (t) => [
      { key: 'manual', label: t.manual, line: '/vcc-config mode:manual' },
      { key: 'auto', label: t.auto, line: '/vcc-config mode:auto' },
      { key: 'auto75', label: t.auto75, line: '/vcc-config mode:auto threshold:0.75' },
      { key: 'keep2', label: t.keep2, line: '/vcc-config keep:2' },
      { key: 'reset', label: t.reset, line: '/vcc-config reset' },
    ];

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
        const sessions = typeof ctx?.get === 'function' ? ctx.get('sessions') : undefined;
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

    return {
      // Only `slots` is a hard dependency: a host without the locale service
      // must still render the menu, just in English, rather than not at all.
      inject: ['slots'],
      apply(ctx) {
        const stringsNow = () => strings(ctx);
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-vcc-menu',
          order: 5,
        }, (slotProps) => h(VccMenu, { strings: stringsNow, ctx, slotProps })));
      },
    };
  },
});
