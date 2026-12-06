import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Config, apply, inject, name } from '../lib/index.js';
import { DEFAULT_SETTINGS, MODES, resolveSettings } from '../lib/core/settings.js';

/** The smallest ctx that can mount the plugin. */
const createCtx = () => ({
  commands: { register: () => () => {} },
  tools: { register: () => () => {} },
  sessionProjections: { register: () => {} },
  on: () => () => {},
  effect: (factory) => factory(),
  get: () => undefined,
});

describe('Config schema export', () => {
  it('is exported beside apply/inject/name, which is how DSH finds a settings form', () => {
    assert.equal(typeof Config, 'function');
    assert.equal(typeof apply, 'function');
    assert.equal(inject.includes('commands'), true);
    assert.equal(name, 'dsh-vcc');
  });

  it('resolves every default from an empty Config row', () => {
    assert.deepEqual(Config({}), {
      enabled: true,
      mode: 'manual',
      autoThreshold: 0.8,
      keepTailTurns: 1,
      trackedCommands: [],
      debug: false,
    });
  });

  it('agrees with the runtime defaults', () => {
    const fromSchema = Config({});
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      assert.deepEqual(fromSchema[key], DEFAULT_SETTINGS[key], `default for ${key}`);
    }
  });

  it('accepts every documented mode', () => {
    for (const mode of MODES) assert.equal(Config({ mode }).mode, mode);
  });

  it('rejects an unknown mode', () => {
    assert.throws(() => Config({ mode: 'sometimes' }));
  });

  it('bounds autoThreshold to (0, 1]', () => {
    assert.equal(Config({ autoThreshold: 0.5 }).autoThreshold, 0.5);
    assert.throws(() => Config({ autoThreshold: 0 }));
    assert.throws(() => Config({ autoThreshold: 1.5 }));
  });

  it('accepts keepTailTurns=0 but not a negative or fractional value', () => {
    assert.equal(Config({ keepTailTurns: 0 }).keepTailTurns, 0);
    assert.throws(() => Config({ keepTailTurns: -1 }));
    assert.throws(() => Config({ keepTailTurns: 1.5 }));
  });

  it('projects to a JSON schema the settings UI can render', () => {
    const json = Config.toJSON();
    assert.equal(typeof json, 'object');
    assert.ok(json.refs !== undefined, 'has a ref table');
    assert.match(JSON.stringify(json), /compaction mode|manual/);
  });

  it('still guards at apply time, so a hand-edited row cannot half-run', async () => {
    // apply is async (it awaits the projection registration), so the guard
    // surfaces as a rejection rather than a synchronous throw.
    await assert.rejects(() => apply(createCtx(), { mode: 'nope' }), /"mode"/);
  });

  it('accepts a schema-resolved config', async () => {
    await apply(createCtx(), Config({ mode: 'auto' }));
  });

  it('keeps the hand-written resolver and the schema compatible', () => {
    for (const cfg of [{}, { mode: 'auto' }, { mode: 'override', autoThreshold: 0.5 }, { mode: 'auto', enabled: false }]) {
      assert.deepEqual(resolveSettings(Config(cfg)), Config(cfg));
    }
  });
});
