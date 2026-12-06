// The client bundle is the one file the host-side tests cannot reach through
// require: it is a browser module-loader registration, not a CommonJS module.
// These tests load it the way the webserver does — evaluate against a stubbed
// `window.__ModuleLoader__`, then run the captured factory with a fake React —
// and pin the wiring that the missing Compact tab proved fragile: the inject
// declaration (an undeclared service resolves to undefined and the plugin
// silently skips whatever it guards) and the registrations apply() must make.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const CLIENT_PATH = fileURLToPath(new URL('../lib/client.js', import.meta.url));

const FAKE_REACT = {
  createElement: (type, props, ...children) => ({ type, props: props ?? null, children }),
};

/** Evaluate the bundle with a stubbed module loader; return the captured registration. */
const loadRegistration = () => {
  const source = readFileSync(CLIENT_PATH, 'utf8');
  let captured = null;
  const window = { __ModuleLoader__: { load(registration) { captured = registration; } } };
  new Function('window', source)(window);
  assert.ok(captured !== null, 'bundle did not register with the module loader');
  return captured;
};

/** Run the bundle factory the way the client runtime does. */
const loadPlugin = () => loadRegistration().factory((name) => {
  assert.equal(name, 'react', 'the bundle must only require react');
  return FAKE_REACT;
});

/**
 * A context that records what apply() wires. `get` behaves like the cordis
 * isolate lookup the bundle's probes use; the direct properties mirror what
 * the loader provisions once a service is declared in inject.
 */
const createCtx = (localeId) => {
  const calls = {
    slotInjections: [],
    dockCells: [],
    paneCells: [],
    tabs: [],
    effects: [],
    openTabKinds: [],
  };
  const services = {
    locale: { getLocale: () => localeId },
    sessions: { sessionOf: () => ({ sessionId: 'svc-session' }) },
    remote: { commands: { execute: () => {} } },
    commandUi: {},
    sidebarRightTabs: {
      register(definition) {
        calls.tabs.push(definition);
        return () => {};
      },
    },
    sidebarRight: {
      openTab(kind) {
        calls.openTabKinds.push(kind);
      },
    },
  };
  const ctx = {
    get(name) {
      return services[name];
    },
    effect(fn, label) {
      calls.effects.push(label);
      const dispose = fn();
      return typeof dispose === 'function' ? dispose : undefined;
    },
    slots: {
      inject(name, callback) {
        calls.slotInjections.push(name);
        return callback();
      },
      register(definition, component) {
        const cell = { definition, component };
        if (definition.name === 'conversation.composer.dock') calls.dockCells.push(cell);
        if (definition.name === 'sidebar.right.pane.tab') calls.paneCells.push(cell);
        return () => {};
      },
    },
    ...services,
  };
  return { ctx, calls };
};

describe('client bundle wiring', () => {
  it('registers under the dsh-vcc id and requires only react', () => {
    const registration = loadRegistration();
    assert.equal(registration.id, 'dsh-vcc');
    assert.equal(typeof registration.factory, 'function');
    assert.doesNotThrow(() => loadPlugin());
  });

  it('declares every service it reaches for', () => {
    const plugin = loadPlugin();
    // The missing Compact tab was an undeclared service: `ctx.get` resolves to
    // undefined for names the loader never wired into this plugin's context,
    // so the tab registration was silently skipped.
    for (const name of [
      'slots',
      'locale',
      'sessions',
      'remote',
      'commandUi',
      'sidebarRightTabs',
      'sidebarRight',
    ]) {
      assert.ok(plugin.inject.includes(name), `inject must declare "${name}"`);
    }
  });

  it('apply registers the composer dock cell and the panel tab', () => {
    const plugin = loadPlugin();
    const { ctx, calls } = createCtx('en');
    plugin.apply(ctx);

    // Both slot declarations are waited for, in registration order.
    assert.deepEqual(calls.slotInjections, ['conversation.composer.dock', 'sidebar.right.pane.tab']);

    // Composer menu: the official nested inject→register shape, order 5.
    assert.equal(calls.dockCells.length, 1);
    assert.equal(calls.dockCells[0].definition.name, 'conversation.composer.dock');
    assert.equal(calls.dockCells[0].definition.id, 'dsh-vcc-menu');
    assert.equal(calls.dockCells[0].definition.order, 5);
    assert.equal(typeof calls.dockCells[0].component, 'function');

    // Panel tab: registered through the service, disposed by the effect wrapper.
    assert.equal(calls.tabs.length, 1, 'the panel tab must be registered exactly once');
    assert.equal(calls.tabs[0].id, 'dsh-vcc');
    assert.equal(calls.tabs[0].kind, 'dsh-vcc');
    assert.equal(typeof calls.tabs[0].title, 'function');
    assert.ok(calls.effects.includes('dsh-vcc: panel tab'), 'tab registration must be effect-wrapped');

    // Pane body keyed by the tab definition id, so the pane can resolve it.
    assert.equal(calls.paneCells.length, 1);
    assert.equal(calls.paneCells[0].definition.name, 'sidebar.right.pane.tab');
    assert.equal(calls.paneCells[0].definition.key, 'dsh-vcc');
    assert.equal(typeof calls.paneCells[0].component, 'function');
  });

  it('the tab title follows the active locale', () => {
    const plugin = loadPlugin();

    const zh = createCtx('zh-CN');
    plugin.apply(zh.ctx);
    assert.equal(zh.calls.tabs[0].title(), '压缩历史');

    const en = createCtx('en-US');
    plugin.apply(en.ctx);
    assert.equal(en.calls.tabs[0].title(), 'Compaction history');
  });
});