import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { apply, inject, name } from '../lib/index.js';
import { COMPACTOR } from '../lib/core/build-sections.js';

/** The smallest ctx that can mount the plugin: a command registry and effects. */
const createCtx = () => {
  const registered = [];
  const disposers = [];
  return {
    registered,
    commands: {
      register(definition) {
        registered.push(definition);
        return () => {
          const at = registered.indexOf(definition);
          if (at >= 0) registered.splice(at, 1);
        };
      },
    },
    effect(execute, effectLabel) {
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
  it('declares the plugin name and the commands dependency', () => {
    assert.equal(name, COMPACTOR);
    assert.deepEqual(inject, ['commands']);
  });

  it('registers exactly one command, named dsh-vcc without a slash', () => {
    const ctx = createCtx();
    apply(ctx);
    assert.equal(ctx.registered.length, 1);
    assert.equal(ctx.registered[0].name, 'dsh-vcc');
  });

  it('describes the command and advertises the keep:N [prompt] input', () => {
    const ctx = createCtx();
    apply(ctx);
    const [definition] = ctx.registered;
    assert.ok(definition.description.trim().length > 0);
    assert.equal(definition.input.hint, 'keep:N [prompt]');
    assert.equal(typeof definition.handler, 'function');
  });

  it('unregisters the command when its effect is disposed', () => {
    const ctx = createCtx();
    apply(ctx);
    ctx.disposeAll();
    assert.equal(ctx.registered.length, 0);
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
