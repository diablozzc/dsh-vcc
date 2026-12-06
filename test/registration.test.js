import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { apply, inject, name } from '../lib/index.js';
import { COMPACTOR } from '../lib/core/build-sections.js';
import { TIMELINE_PROJECTION_KEY } from '../lib/timeline-projection.js';
import { RECALL_PROJECTION_KEY } from '../lib/recall-projection.js';

/** The smallest ctx that can mount the plugin: command, tool and projection registries plus effects. */
const createCtx = () => {
  const registered = [];
  const registeredTools = [];
  const registeredProjections = [];
  const disposers = [];
  return {
    registered,
    registeredTools,
    registeredProjections,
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
    // The real registry ties each registration to the registrant's fiber
    // lifecycle (unloading removes the key), so apply needs no disposer here.
    sessionProjections: {
      register(definition) {
        registeredProjections.push(definition);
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
    assert.deepEqual(inject, ['commands', 'tools', 'sessionProjections']);
  });

  it('registers every command, without a leading slash', async () => {
    const ctx = createCtx();
    await apply(ctx);
    assert.deepEqual(ctx.registered.map((definition) => definition.name), ['dsh-vcc', 'vcc-config', 'vcc-recall']);
  });

  it('describes the compaction command and advertises keep:N [prompt]', async () => {
    const ctx = createCtx();
    await apply(ctx);
    const [definition] = ctx.registered;
    assert.ok(definition.description.trim().length > 0);
    assert.equal(definition.input.hint, 'keep:N [prompt]');
    assert.equal(typeof definition.handler, 'function');
  });

  it('registers the vcc_recall tool exactly once', async () => {
    const ctx = createCtx();
    await apply(ctx);
    assert.equal(ctx.registeredTools.length, 1);
    assert.equal(ctx.registeredTools[0].name, 'vcc_recall');
  });

  it('registers the Compaction timeline and recall projections exactly once', async () => {
    const ctx = createCtx();
    await apply(ctx);
    assert.equal(ctx.registeredProjections.length, 2);
    assert.deepEqual(ctx.registeredProjections.map((definition) => definition.key), [TIMELINE_PROJECTION_KEY, RECALL_PROJECTION_KEY]);
    assert.ok(ctx.registeredProjections.every((definition) => typeof definition.apply === 'function'));
  });

  it('unregisters every registration when its effect is disposed', async () => {
    const ctx = createCtx();
    await apply(ctx);
    ctx.disposeAll();
    assert.equal(ctx.registered.length, 0);
    assert.equal(ctx.registeredTools.length, 0);
  });

  it('forwards the invocation to the command handler', async () => {
    const ctx = createCtx();
    await apply(ctx);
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
