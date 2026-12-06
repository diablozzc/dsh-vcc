import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  compressionRate,
  formatPercent,
  isRecallHit,
  keepTailFidelity,
  recallHitRate,
} from '../bench/metrics.js';
import { makeSyntheticSession, mulberry32 } from '../bench/synthetic-session.js';
import { runScenario, runBench, SCENARIOS } from '../bench/replay.js';

describe('compressionRate', () => {
  it('reports the share of token weight removed', () => {
    assert.equal(compressionRate({ tokensBefore: 100, tokensAfter: 25 }), 0.75);
    assert.equal(compressionRate({ tokensBefore: 100, tokensAfter: 100 }), 0);
  });

  it('can report a negative rate when the Summary outweighs the span', () => {
    // Text-only sessions can grow: kept events + Summary vs a small span.
    assert.equal(compressionRate({ tokensBefore: 100, tokensAfter: 150 }), -0.5);
  });

  it('returns null when the inputs cannot yield a meaningful rate', () => {
    assert.equal(compressionRate({ tokensBefore: 0, tokensAfter: 10 }), null);
    assert.equal(compressionRate({ tokensBefore: -5, tokensAfter: 1 }), null);
    assert.equal(compressionRate({ tokensBefore: 100, tokensAfter: -1 }), null);
    assert.equal(compressionRate({ tokensBefore: Infinity, tokensAfter: 1 }), null);
    assert.equal(compressionRate({ tokensBefore: 100, tokensAfter: NaN }), null);
    assert.equal(compressionRate(), null);
    assert.equal(compressionRate({}), null);
  });
});

describe('isRecallHit', () => {
  it('recognises the success headers formatSearch prints', () => {
    assert.equal(isRecallHit('2 matches (scope: all):\n...'), true);
    assert.equal(isRecallHit('12 matches:\n...'), true);
    assert.equal(isRecallHit('Page 2/3 (7 matches:\n...'), true);
  });

  it('never counts a miss, an error, or a non-string', () => {
    assert.equal(isRecallHit('No matches for "vcc000001t0" in session history.'), false);
    assert.equal(isRecallHit('Nothing on the current conversation path; showing 3 matches (scope:\'all\').'), false);
    assert.equal(isRecallHit(''), false);
    assert.equal(isRecallHit(undefined), false);
    assert.equal(isRecallHit(42), false);
  });
});

describe('recallHitRate', () => {
  it('is null for an empty probe list, not zero percent', () => {
    assert.deepEqual(recallHitRate([]), { hits: 0, total: 0, rate: null });
    assert.deepEqual(recallHitRate(), { hits: 0, total: 0, rate: null });
  });

  it('counts hits over the whole list', () => {
    const rate = recallHitRate([
      { output: '1 matches:\n...' },
      { output: 'No matches for "x" in session history.' },
      { output: 'Page 1/2 (9 matches:\n...' },
    ]);
    assert.deepEqual(rate, { hits: 2, total: 3, rate: 2 / 3 });
  });
});

describe('keepTailFidelity', () => {
  const events = [
    { seq: 0, type: 'user/message', data: { text: 'a' } },
    { seq: 1, type: 'assistant/message', data: { text: 'b' } },
    { seq: 2, type: 'tool/result', data: { text: 'c' } },
  ];
  const session = {
    surface: { nodes: [0, 1, 2] },
    eventAt: (seq) => events[seq],
  };
  const snapshot = events.map((event) => ({ seq: event.seq, json: JSON.stringify(event) }));

  it('is 1.0 when every promised event survives verbatim', () => {
    const result = keepTailFidelity({ expectedSeqs: [0, 1, 2], session, snapshot });
    assert.equal(result.fidelity, 1);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(result.altered, []);
    assert.equal(result.intact, 3);
    assert.equal(result.expected, 3);
  });

  it('lists promised seqs that left the surface as missing', () => {
    const result = keepTailFidelity({ expectedSeqs: [1, 2], session: { ...session, surface: { nodes: [0, 2] } }, snapshot });
    assert.equal(result.fidelity, 0.5);
    assert.deepEqual(result.missing, [1]);
  });

  it('lists promised seqs still on the surface but changed as altered', () => {
    const mutated = { ...session, eventAt: (seq) => (seq === 1 ? { seq: 1, data: { text: 'rewritten' } } : events[seq]) };
    const result = keepTailFidelity({ expectedSeqs: [0, 1], session: mutated, snapshot });
    assert.equal(result.fidelity, 0.5);
    assert.deepEqual(result.altered, [1]);
    assert.deepEqual(result.missing, []);
  });

  it('is null when nothing was promised (keep:0)', () => {
    const result = keepTailFidelity({ expectedSeqs: [], session, snapshot });
    assert.equal(result.fidelity, null);
    assert.equal(result.expected, 0);
  });
});

describe('formatPercent', () => {
  it('renders rates and keeps null an em dash', () => {
    assert.equal(formatPercent(null), '—');
    assert.equal(formatPercent(undefined), '—');
    assert.equal(formatPercent(0.724), '72.4%');
    assert.equal(formatPercent(1), '100.0%');
    assert.equal(formatPercent(0), '0.0%');
  });
});

describe('mulberry32', () => {
  it('is deterministic and stays in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let index = 0; index < 50; index += 1) {
      const value = a();
      assert.equal(value, b());
      assert.ok(value >= 0 && value < 1);
    }
  });
});

describe('makeSyntheticSession', () => {
  it('emits five balanced events per turn in the right order', () => {
    const { session } = makeSyntheticSession({ seed: 7, turns: 6 });
    const events = session.ownEvents();
    assert.equal(events.length, 30);
    for (let turn = 0; turn < 6; turn += 1) {
      const slice = events.slice(turn * 5, turn * 5 + 5);
      assert.deepEqual(slice.map((event) => event.type), [
        'user/message',
        'assistant/message',
        'tool/result',
        'tool/result',
        'assistant/message',
      ]);
      assert.equal(slice[1].data.message.content.length, 2);
      for (const block of slice[1].data.message.content) {
        assert.equal(block.type, 'tool-call');
      }
      // Every result pairs with a call from the same turn.
      const callIds = slice[1].data.message.content.map((block) => block.id);
      assert.equal(slice[2].data.message.toolCallId, callIds[0]);
      assert.equal(slice[3].data.message.toolCallId, callIds[1]);
    }
  });

  it('embeds a unique needle in the request and the closing reply', () => {
    const { needles } = makeSyntheticSession({ seed: 7, turns: 6 });
    const tokens = new Set(needles.map((needle) => needle.token));
    assert.equal(tokens.size, 6);
    for (const needle of needles) {
      assert.equal(needle.seqs.length, 5);
      assert.equal(needle.userSeq, needle.seqs[0]);
      assert.deepEqual(needle.seqs, [...needle.seqs].sort((left, right) => left - right));
    }
  });

  it('rebuilds the same session byte for byte for the same seed', () => {
    const first = makeSyntheticSession({ seed: 11, turns: 4 });
    const second = makeSyntheticSession({ seed: 11, turns: 4 });
    assert.equal(
      JSON.stringify(first.session.ownEvents()),
      JSON.stringify(second.session.ownEvents()),
    );
    assert.deepEqual(first.needles, second.needles);
  });

  it('produces different content for different seeds', () => {
    const first = makeSyntheticSession({ seed: 11, turns: 4 });
    const second = makeSyntheticSession({ seed: 12, turns: 4 });
    assert.notDeepEqual(first.needles, second.needles);
  });

  it('never touches the clock', () => {
    const { session } = makeSyntheticSession({ seed: 3, turns: 3 });
    for (const event of session.ownEvents()) {
      assert.equal(event.time, event.seq);
    }
  });
});

describe('runScenario', () => {
  const byName = (name) => SCENARIOS.find((scenario) => scenario.name === name);

  it('compacts short-8 with full recall and full KeepTail fidelity', () => {
    const report = runScenario(byName('short-8'));
    assert.equal(report.ok, true);
    assert.ok(report.compression > 0 && report.compression < 1);
    assert.equal(report.recall.all.rate, 1);
    assert.equal(report.recall.lineage.rate, 1);
    assert.equal(report.keepTail.fidelity, 1);
    assert.deepEqual(report.keepTail.missing, []);
    assert.equal(report.previousSummaryUsed, false);
    assert.equal(report.cutReason, 'kept-tail');
  });

  it('keeps the newest turn findable on the visible surface even in long-40', () => {
    const report = runScenario(byName('long-40'));
    assert.equal(report.ok, true);
    assert.equal(report.recall.all.rate, 1);
    assert.equal(report.keepTail.fidelity, 1);
    // KeepTail keeps the last turn verbatim, so its needle must still be
    // searchable on the visible surface — the one lineage guarantee.
    const last = report.probes.at(-1);
    assert.equal(isRecallHit(last.lineage), true);
  });

  it('merges the previous Summary on the second Compaction of twice-24', () => {
    const report = runScenario(byName('twice-24'));
    assert.equal(report.ok, true);
    assert.equal(report.rounds.length, 2);
    assert.equal(report.rounds[0].previousSummaryUsed, false);
    assert.equal(report.rounds[1].previousSummaryUsed, true);
    assert.equal(report.recall.all.rate, 1);
    assert.equal(report.keepTail.fidelity, 1);
    // Headline numbers describe the first Compaction, where the weight left.
    assert.equal(report.tokensBefore, report.rounds[0].tokensBefore);
    assert.ok(report.compression > 0);
  });

  it('promises nothing for keep:0 and reports fidelity as null', () => {
    const report = runScenario(byName('keep0-16'));
    assert.equal(report.ok, true);
    assert.equal(report.keptUserTurns, 0);
    assert.equal(report.keepTail.fidelity, null);
    assert.equal(report.keepTail.expected, 0);
    assert.equal(report.recall.all.rate, 1);
    assert.ok(report.compression > 0);
  });

  it('is deterministic: the same scenario replays to identical bytes', () => {
    const scenario = byName('short-8');
    assert.equal(
      JSON.stringify(runScenario(scenario)),
      JSON.stringify(runScenario(scenario)),
    );
  });

  it('runs the whole frozen scenario set', () => {
    const reports = runBench();
    assert.equal(reports.length, SCENARIOS.length);
    assert.ok(reports.every((report) => report.ok === true));
    assert.equal(
      reports.reduce((total, report) => total + report.recall.all.hits, 0),
      reports.reduce((total, report) => total + report.recall.all.total, 0),
    );
  });
});