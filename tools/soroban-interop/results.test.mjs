import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, accepted, bind, operations } from './results.mjs';
const rows = (p) =>
  operations.map((op) => ({
    title: 'host evidence ' + op + ' CLI protocol ' + p,
    status: 'passed',
  }));
const checks = (p, items = rows(p)) => ({
  probe: 'completed',
  exit: 0,
  comparisons: {
    exit: 0,
    ...compare(p, { testResults: [{ assertionResults: items }] }),
  },
});
test('partial or missing probe cannot erase the other results or satisfy the gate', () => {
  const a = checks(27);
  assert.equal(accepted({ protocols: { 27: a, 30: checks(30) } }), true);
  for (const b of [
    undefined,
    { probe: 'failed' },
    checks(30, rows(27)),
    checks(30, rows(30).slice(1)),
    checks(30, rows(30).concat(rows(30))),
  ]) {
    assert.equal(accepted({ protocols: { 27: a, 30: b } }), false);
    assert.equal(a.comparisons.results.upload, 'compatible');
  }
});
test('a protected rejection and an unrelated failure are independently classified', () => {
  const [upload, create] = rows(27);
  const result = checks(27, [
    {
      ...upload,
      status: 'failed',
      failureMessages: [
        'Host resource XDR changed between modes. Preview rejected. Independent review required.',
      ],
    },
    { ...create, status: 'failed', failureMessages: ['unrelated'] },
  ]);
  assert.deepEqual(result.comparisons.results, {
    upload: 'rejected-unchanged',
    create: 'failed',
  });
  assert.equal(accepted({ protocols: { 27: result, 30: checks(30) } }), false);
});
test('stale R1, wrong protocol and wrong payment evidence cannot enter comparisons', () => {
  const sample = {
    protocol: 27,
    digest: 'hash',
    oneUnitControl: {},
    upload: {
      record: { transactionData: 'a' },
      enforce: { transactionData: 'b' },
      sensitivity: { independentEnforce: {} },
    },
  };
  sample.create = sample.upload;
  const raw = JSON.stringify(sample);
  assert.equal(bind(raw, 27, 'hash').length, 64);
  assert.throws(() => bind(raw, 30, 'hash'));
  assert.throws(() => bind(raw, 27, 'other'));
  assert.throws(() =>
    bind(JSON.stringify({ ...sample, oneUnitControl: undefined }), 27, 'hash'),
  );
});

test('experimental acceptance requires four own results and cannot satisfy production', () => {
  const protocols = {};
  for (const p of [27, 30]) {
    const items = rows(p).map((r) => ({
      ...r,
      title: r.title.replace('host evidence', 'option B'),
    }));
    const report = { testResults: [{ assertionResults: items }] };
    protocols[p] = {
      probe: 'completed',
      exit: 0,
      optionB: { exit: 0, ...compare(p, report, true) },
      comparisons: { exit: 0, ...compare(p, report) },
    };
  }
  assert.equal(accepted({ protocols }, 'optionB'), true);
  assert.equal(accepted({ protocols }), false);
  protocols[30].optionB.results.upload = 'missing';
  assert.equal(accepted({ protocols }, 'optionB'), false);
});
