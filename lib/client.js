// dsh-vcc — the menu under the composer.
//
// A small control in `conversation.composer.dock`: the current compaction
// behaviour for this session, and one click away from changing it. It renders
// with plain React (no Harness client package may be imported) and inherits the
// host's colours through `currentColor` so it follows light/dark without
// depending on token names.
//
// Two ways to apply a choice, in order of preference:
//  1. `host.call('set-settings', …)` when this package has a Host half bridge;
//  2. otherwise copy the equivalent `/vcc-config …` line, so the control is
//     still a usable shortcut instead of a dead button.
window.__ModuleLoader__.load({
  id: 'dsh-vcc',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const MODES = ['manual', 'auto'];

    const TEXT = {
      zh: {
        label: '压缩',
        title: 'dsh-vcc 压缩设置（仅此会话）',
        manual: '手动 —— 只用 /dsh-vcc',
        auto: '自动 —— 上下文将满时自己压',
        auto75: '自动 · 阈值 0.75',
        keep2: '保留最近 2 个用户回合',
        reset: '恢复默认配置',
        copied: '已复制命令，粘贴到输入框即可执行',
        failed: '无法应用，请手动执行',
      },
      en: {
        label: 'Compact',
        title: 'dsh-vcc settings for this session',
        manual: 'Manual — only /dsh-vcc',
        auto: 'Auto — compact when context fills',
        auto75: 'Auto · threshold 0.75',
        keep2: 'Keep the last 2 user turns',
        reset: 'Back to the profile defaults',
        copied: 'Command copied — paste it into the composer',
        failed: 'Could not apply — run it manually',
      },
    };

    const strings = (ctx) => {
      let id = '';
      try {
        const locale = ctx.get('locale');
        id = locale?.getLocale?.()?.id ?? locale?.getSnapshot?.()?.id ?? '';
      } catch {
        id = '';
      }
      return String(id).toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en;
    };

    /** Menu rows: label, the command line that expresses the same choice. */
    const ROWS = (t) => [
      { key: 'manual', label: t.manual, line: '/vcc-config mode:manual' },
      { key: 'auto', label: t.auto, line: '/vcc-config mode:auto' },
      { key: 'auto75', label: t.auto75, line: '/vcc-config mode:auto threshold:0.75' },
      { key: 'keep2', label: t.keep2, line: '/vcc-config keep:2' },
      { key: 'reset', label: t.reset, line: '/vcc-config reset' },
    ];

    const css = (() => {
      const styles = {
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
          'min-width:230px',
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
        note: 'padding:4px 8px 6px;font-size:11px;opacity:.65;line-height:1.45',
      };
      return styles;
    })();

    function VccMenu(props) {
      const stringsRef = React.useRef(null);
      if (stringsRef.current === null) stringsRef.current = props.strings;
      const t = stringsRef.current;

      const [open, setOpen] = React.useState(false);
      const [note, setNote] = React.useState('');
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

      const apply = async (row) => {
        setOpen(false);
        // Prefer the package-private bridge; fall back to the command line.
        try {
          if (typeof props.hostCall === 'function') {
            await props.hostCall('set-settings', { line: row.line });
            setNote('');
            return;
          }
        } catch {
          // fall through to the clipboard path
        }
        try {
          await navigator.clipboard.writeText(row.line);
          setNote(t.copied);
        } catch {
          setNote(`${t.failed}: ${row.line}`);
        }
      };

      const children = [];
      if (note !== '') children.push(h('div', { key: 'note', style: { whiteSpace: 'normal' } }, note));
      children.push(
        h('button', {
          key: 'trigger',
          type: 'button',
          title: t.title,
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          style: Object.assign({}, parseStyle(css.button), open ? parseStyle(css.buttonOpen) : {}),
          onClick: () => {
            setNote('');
            setOpen((value) => !value);
          },
        }, t.label),
      );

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

    /** `a:b;c:d` → object, so the styles above read as CSS. */
    function parseStyle(text) {
      const out = {};
      for (const declaration of String(text).split(';')) {
        const at = declaration.indexOf(':');
        if (at <= 0) continue;
        const key = declaration.slice(0, at).trim();
        const value = declaration.slice(at + 1).trim();
        if (key === '' || value === '') continue;
        const name = key.startsWith('--') ? key : key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        out[name] = value;
      }
      return out;
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const t = strings(ctx);
        const hostCall = typeof host === 'object' && host !== null && typeof host.call === 'function'
          ? (method, args) => host.call(method, args)
          : undefined;
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-vcc-menu',
          order: 5,
        }, (props) => h(VccMenu, { strings: t, hostCall, ...props })));
      },
    };
  },
});
