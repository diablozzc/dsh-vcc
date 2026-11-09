import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { apply, inject, name } from '../lib/index.js';
import { COMPACTOR } from '../lib/core/build-sections.js';

/** The smallest ctx that can mount the plugin: a command registry, a tool registry and effects. */
const createCtx = () => {
  const registered = [];
  const registeredTools = [];
  const disposers = [];
  return {
    registered,
    registeredTools,
    commands: {
      register(definition) {
        registered.push(definition);
        return () => {
          const at = registered.indexOf(definition);
          if (at >= 0) registered.splice(at, 1);
        };
      },
    },
    tools: {
      register(definition) {
        registeredTools.push(definition);
        return () => {
          const at = registeredTools.indexOf(definition);
          if (at >= 0) registeredTools.splice(at, 1);
        };
      },
    },
    effect(execute) {
      const dispose = typeof execute === 'function' ? execute() : undefined;
      disposers.push(typeof dispose === 'function' ? dispose : () => {});
      return () => {
        for (const disposer of disposers.splice(0).reverse()) disposer();
      };
    },
    get: () => undefined,
    disposeAll() {
      for (const disposer of disposers.splice(0).reverse()) disposer();
    },
  };
};

describe('plugin registration', () => {
  it('declares the plugin name and its service dependencies', () => {
    assert.equal(name, COMPACTOR);
    assert.deepEqual(inject, ['commands', 'tools']);
  });

  it('registers every command, without a leading slash', () => {
    const ctx = createCtx();
    apply(ctx);
    assert.deepEqual(ctx.registered.map((definition) => definition.name), ['dsh-vcc', 'vcc-config', 'vcc-recall']);
  });

  it('describes the compaction command and advertises keep:N [prompt]', () => {
    const ctx = createCtx();
    apply(ctx);
    const [definition] = ctx.registered;
    assert.ok(definition.description.trim().length > 0);
    assert.equal(definition.input.hint, 'keep:N [prompt]');
    assert.equal(typeof definition.handler, 'function');
  });

  it('registers the vcc_recall tool exactly once', () => {
    const ctx = createCtx();
    apply(ctx);
    assert.equal(ctx.registeredTools.length, 1);
    assert.equal(ctx.registeredTools[0].name, 'vcc_recall');
  });

  it('unregisters every registration when its effect is disposed', () => {
    const ctx = createCtx();
    apply(ctx);
    ctx.disposeAll();
    assert.equal(ctx.registered.length, 0);
    assert.equal(ctx.registeredTools.length, 0);
  });

  it('forwards the invocation to the command handler', async () => {
    const ctx = createCtx();
    apply(ctx);
    const result = await ctx.registered[0].handler({
      commandId: 'c',
      agent: { id: 's', session: undefined },
      rawInput: '',
      attachments: [],
      signal: new AbortController().signal,
    });
    assert.equal(result.kind, 'error');
  });
});
