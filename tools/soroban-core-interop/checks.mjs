import { failureSummary, verifyFailure } from './evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import {
  enc,
  decode,
  hash,
  x,
  payment,
  fixture,
} from '../soroban-rpc-interop/policy.mjs';
import { pins, isolation, binaries } from '../soroban-rpc-interop/runtime.mjs';
import { f, controlled, estimate } from './fixtures.mjs';
import {
  sdk,
  privateIdentity,
  build,
  simulation,
  authorize,
  prepare,
} from './prepare.mjs';
import {
  verifyReport,
  binding,
  endpoint,
  experiment,
  guarded,
  oneShot,
  receipt,
} from './flow.mjs';

const signal = () => new globalThis.AbortController().signal;
const report = () => ({
  schema: 'sr4c-application-v2',
  context: binding(env, 27),
  nonce: '2'.repeat(32),
  wasm: hash(f.wasm),
  phase: 'test',
  operations: [],
  snapshots: [],
});
const contexts = new WeakMap();
const run = async (env, p = 27, r = report()) => {
  const expected = { context: { ...r.context }, nonce: r.nonce };
  contexts.set(r, expected);
  await experiment(f, p, env, r, signal(), expected);
  return r;
};
const env = {
  GITHUB_REPOSITORY: 'Sumanpradhan1706/stellar-revive',
  GITHUB_ACTOR: 'Sumanpradhan1706',
  GITHUB_TRIGGERING_ACTOR: 'Sumanpradhan1706',
  GITHUB_REF: 'refs/heads/feat/sr-006d-soroban-host-interoperability',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_ACTIONS: 'true',
  RUNNER_OS: 'Linux',
  RUNNER_ARCH: 'X64',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_RUN_ID: '12',
  REVIEWED_SHA: 'a'.repeat(40),
  AUTHORIZE: 'APPLY-TWO-PRIVATE-TRANSACTIONS',
};
for (const p of [27, 30])
  test('controlled two-ledger applications P' + p, async () => {
    const api = controlled(p),
      r = report();
    r.context.protocol = p;
    let cleaned = false;
    await guarded(
      r,
      () => run(api, p, r),
      () => {
        cleaned = true;
      },
    );
    assert(cleaned && r.complete);
    verifyReport(JSON.parse(JSON.stringify(r)), contexts.get(r));
    assert.equal(binding(env, p).protocol, p);
    assert.deepEqual(api.calls, ['upload', 'create']);
    assert.deepEqual(
      r.snapshots.map((o) => o.ledger),
      [100, 101, 102],
    );
    for (const o of r.operations) {
      assert.equal(o.phase, 'verified');
      assert.equal(o.fees.refund, '10');
      assert.equal(o.fees.balanceDelta, '-600');
      assert.equal(o.fees.feeCharged, '600');
      assert.equal(o.simulations.length, 4);
      assert.equal(
        o.simulations[1].instructions - o.simulations[0].instructions,
        542,
      );
      assert.equal(o.write.remainingInclusive, 1000);
    }
    assert.equal(r.operations[1].constructorState.count, '0');
    const text = JSON.stringify(r);
    assert(
      !text.includes(f.passphrase) &&
        !text.includes(f.network) &&
        !text.includes(f.source),
    );
    assert(!/envelopeXdr|signature|privateKey|seed/i.test(text));
  });
for (const k of Object.keys(env))
  test('manual context requires ' + k, () =>
    assert.throws(() => binding({ ...env, [k]: 'invalid' }, 27)),
  );
test('unsupported protocol', () => assert.throws(() => binding(env, 28)));
test('fixed read surface', () => {
  for (const name of [
    'sendTransaction',
    'https://example.invalid',
    'http://127.0.0.1:11626/tx',
    'getAccount',
  ])
    assert.throws(() => endpoint(name));
  assert.equal(endpoint('getTransaction'), 'http://127.0.0.1:8003/');
});
test('incorrect image config', () =>
  assert.throws(() =>
    isolation({ Image: 'sha256:' + pins[30].config }, pins[27]),
  ));
test('incorrect executable', () =>
  assert.throws(() =>
    binaries(pins[27].binaries.toReversed().join('\n'), pins[27]),
  ));
for (const [k, v] of Object.entries(sdk.Networks))
  test('reject known network ' + k, () =>
    assert.throws(() => fixture(v, f.wasm)),
  );
test('private substitution', () =>
  assert.throws(() => privateIdentity(f, 'SR4-' + 'c'.repeat(64))));
for (const [name, value] of Object.entries({
  source: 'wrong',
  address: 'wrong',
  salt: Buffer.alloc(32),
  args: [...f.args, x.ScVal.scvU64(1n)],
  network: 'wrong',
  auth: f.create,
}))
  test('reject altered ' + name, () =>
    assert.throws(() => privateIdentity({ ...f, [name]: value }, f.passphrase)),
  );
test('changed WASM bytes', () => {
  const bytes = Buffer.from(f.wasm);
  bytes[0] ^= 1;
  assert.throws(() => payment(bytes));
});
test('fee and lifetime gate', () => {
  const pre = {
    s: { time: 100, ledger: 100 },
    live: [],
    source: { seqNum: 0n, balance: 100000000n },
  };
  const q = prepare(
    f,
    'upload',
    pre,
    (p) => estimate('upload', 100, p.authMode === 'record'),
    {},
  );
  assert.throws(() => authorize(f, pre, 'upload', q, 281));
  assert.throws(() =>
    authorize(
      f,
      pre,
      'upload',
      { ...q, final: { ...q.final, unsigned: q.final.unsigned + 'a' } },
      101,
    ),
  );
  assert.throws(() =>
    authorize(
      f,
      pre,
      'upload',
      { ...q, final: { ...q.final, id: hash('other') } },
      101,
    ),
  );
  assert.throws(() =>
    build(f, 'upload', { ...pre, source: { seqNum: 0n, balance: 1n } }),
  );
});
for (const [k, fault] of Object.entries({
  missing: () => [],
  duplicate: () => [enc(f.auth), enc(f.auth)],
  wrong: () => [enc(f.create)],
  child: () => [
    enc(
      new x.SorobanAuthorizationEntry({
        ...f.auth,
        rootInvocation: new x.SorobanAuthorizedInvocation({
          ...f.auth.rootInvocation,
          subInvocations: [],
        }),
      }),
    ),
  ],
  descendant: () => [
    enc(
      new x.SorobanAuthorizationEntry({
        ...f.auth,
        rootInvocation: new x.SorobanAuthorizedInvocation({
          ...f.auth.rootInvocation,
          subInvocations: [
            ...f.auth.rootInvocation.subInvocations,
            ...f.auth.rootInvocation.subInvocations,
          ],
        }),
      }),
    ),
  ],
  delegated: () => [
    enc(
      new x.SorobanAuthorizationEntry({
        ...f.auth,
        credentials: x.SorobanCredentials.sorobanCredentialsAddress(
          new x.SorobanAddressCredentials({
            address: f.instance.value.contract,
            nonce: 2n,
            signatureExpirationLedger: 200,
            signature: x.ScVal.scvVoid(),
          }),
        ),
      }),
    ),
  ],
}))
  test('reject recording auth ' + k, () => {
    const r = estimate('create');
    r.results[0].auth = fault();
    assert.throws(() => simulation(f, 'create', 101, r, true));
  });
for (const field of [
  'instructions',
  'writeBytes',
  'diskReadBytes',
  'resourceFee',
  'footprint',
])
  test('reject excess or incorrect ' + field, () => {
    const r = estimate('create'),
      d = decode('SorobanTransactionData', r.transactionData);
    r.transactionData = enc(
      new x.SorobanTransactionData({
        ...d,
        resourceFee: field === 'resourceFee' ? 1000001n : d.resourceFee,
        resources: new x.SorobanResources({
          ...d.resources,
          ...(field === 'resourceFee'
            ? {}
            : {
                [field]:
                  field === 'footprint'
                    ? new x.LedgerFootprint({
                        readOnly: [],
                        readWrite: [f.instance],
                      })
                    : 60000000,
              }),
        }),
      }),
    );
    if (field === 'resourceFee') r.minResourceFee = '1000001';
    assert.throws(() => simulation(f, 'create', 101, r, true));
  });
for (const fault of [
  'lost',
  'reject',
  'failed',
  'successHash',
  'ttl',
  'set',
  'charge',
])
  test('controlled stop without resubmission ' + fault, async () => {
    const api = controlled(27, fault),
      r = report();
    await guarded(
      r,
      () => run(api, 27, r),
      () => {},
    );
    assert(!r.complete);
    assert.deepEqual(api.calls, ['upload']);
    assert.equal(r.cleanup, 'complete');
    assert(!JSON.stringify(r).includes(f.passphrase));
    assert.equal(
      r.failure.phase,
      { lost: 'admission', reject: 'admission', failed: 'application' }[
        fault
      ] ?? 'proof',
    );
  });
const cases = {
  wrongNetwork: [
    'getNetwork',
    (r) => {
      r.passphrase = 'wrong';
    },
  ],
  wrongProtocol: [
    'getNetwork',
    (r) => {
      r.protocolVersion = 28;
    },
  ],
  source: [
    'getLedgerEntries',
    (r) => {
      r.entries[0].key = enc(f.instance);
    },
  ],
  sequence: [
    'getLedgerEntries',
    (r) => {
      const a = decode('LedgerEntryData', r.entries[0].xdr).account;
      r.entries[0].xdr = enc(
        x.LedgerEntryData.account(new x.AccountEntry({ ...a, seqNum: 2n })),
      );
    },
  ],
  collision: [
    'getLedgerEntries',
    (r) => {
      r.entries.push({ key: enc(f.instance) });
    },
    101,
  ],
  missingCode: [
    'getLedgerEntries',
    (r) => {
      r.entries.splice(1, 1);
    },
    101,
  ],
  wrongCode: [
    'getLedgerEntries',
    (r) => {
      r.entries[1].xdr = r.entries[0].xdr;
    },
    101,
  ],
  expiredCode: [
    'getLedgerEntries',
    (r) => {
      r.entries[1].liveUntilLedgerSeq = 101;
    },
    101,
  ],
  missingInstance: [
    'getLedgerEntries',
    (r) => {
      r.entries.splice(2, 1);
    },
    102,
  ],
  badInstance: [
    'getLedgerEntries',
    (r) => {
      r.entries[2].xdr = r.entries[1].xdr;
    },
    102,
  ],
  ttlDrift: [
    'getLedgerEntries',
    (r) => {
      r.entries[2].liveUntilLedgerSeq++;
    },
    102,
  ],
  wrongHash: [
    'getTransaction',
    (r) => {
      r.txHash = hash('other');
    },
  ],
  lostEnvelope: [
    'getTransaction',
    (r) => {
      delete r.envelopeXdr;
    },
  ],
  malformedMetadata: [
    'getTransaction',
    (r) => {
      r.resultMetaXdr = 'bad';
    },
  ],
  contradictoryResult: [
    'getTransaction',
    (r) => {
      r.status = 'FAILED';
    },
  ],
  missingResult: [
    'getTransaction',
    (r) => {
      delete r.resultXdr;
    },
  ],
  wrongLedger: [
    'getTransaction',
    (r) => {
      r.latestLedger = 99;
    },
  ],
  historyGap: [
    'getLedgers',
    (r) => {
      r.ledgers = [];
    },
  ],
  malformedHistory: [
    'getLedgers',
    (r) => {
      r.ledgers[0].metadataXdr = 'bad';
    },
  ],
  conflictingHeader: [
    'getLedgers',
    (r) => {
      r.ledgers[0].hash = hash('wrong');
    },
  ],
  incorrectSimulation: [
    'simulateTransaction',
    (r) => {
      r.error = 'secret';
    },
  ],
  incorrectAddress: [
    'simulateTransaction',
    (r) => {
      r.results[0].xdr = enc(f.args[0]);
    },
    101,
  ],
  missingEnforcement: [
    'simulateTransaction',
    (r) => {
      delete r.transactionData;
    },
    101,
  ],
};
for (const [name, [method, alter, ledger]] of Object.entries(cases))
  test('reject ' + name, async () => {
    const api = controlled(),
      read = api.read;
    api.read = (m, p) => {
      const r = read(m, p);
      if (m === method && (!ledger || r.latestLedger === ledger)) alter(r);
      return r;
    };
    await assert.rejects(run(api));
    assert(api.calls.length <= (ledger === 102 ? 2 : 1));
  });
for (const i of [0, 1, 2])
  test('reject altered constructor field ' + i, () => {
    const wire = estimate('create'),
      row = wire.stateChanges[0],
      le = decode('LedgerEntry', row.after),
      d = le.data.contractData,
      v = d.val.instance;
    const storage = v.storage.map((s, j) =>
      j === i ? new x.ScMapEntry({ key: s.key, val: x.ScVal.scvU64(3n) }) : s,
    );
    const val = x.ScVal.scvContractInstance(
      new x.ScContractInstance({ ...v, storage }),
    );
    row.after = enc(
      new x.LedgerEntry({
        ...le,
        data: x.LedgerEntryData.contractData(
          new x.ContractDataEntry({ ...d, val }),
        ),
      }),
    );
    assert.throws(() => simulation(f, 'create', 101, wire, true));
  });
test('instability terminates before admission', async () => {
  const api = controlled(),
    read = api.read;
  let calls = 0;
  api.read = (m, p) =>
    m === 'simulateTransaction' && ++calls === 4
      ? estimate('upload', 100, true)
      : read(m, p);
  await assert.rejects(run(api));
  assert.equal(api.calls.length, 0);
});
test('bounded missing history', async () => {
  let count = 0,
    now = 0;
  await assert.rejects(
    receipt(
      () => {
        count++;
        return {
          status: 'NOT_FOUND',
          txHash: '1'.repeat(64),
          latestLedgerCloseTime: '100',
          oldestLedgerCloseTime: '0',
          latestLedger: 100,
          oldestLedger: 1,
        };
      },
      { id: '1'.repeat(64) },
      '',
      100,
      {},
      signal(),
      () => now,
      async (ms) => {
        now += ms;
      },
    ),
    /timeout/,
  );
  assert.equal(count, 90);
});
test('ordered one shot', () => {
  const once = oneShot();
  assert.throws(() => once('create'));
  once('upload');
  assert.throws(() => once('upload'));
  once('create');
  assert.throws(() => once('create'));
});
test('cleanup and primary failure stay separate', async () => {
  const r = report();
  await guarded(
    r,
    async () => {
      throw Error(f.network);
    },
    () => {
      throw Error(f.passphrase);
    },
  );
  assert.equal(r.cleanup, 'failed');
  assert.equal(r.failure.reason, 'unknownFailure');
  assert(!r.complete);
  assert(
    !JSON.stringify(r).includes(f.network) &&
      !JSON.stringify(r).includes(f.passphrase),
  );
});
test('cleanup alone fails the experiment', async () => {
  const r = report();
  await guarded(
    r,
    () => run(controlled(), 27, r),
    () => {
      throw Error();
    },
  );
  assert(!r.complete);
  assert.equal(r.failure.reason, 'cleanupFailed');
});
test('signed bytes only via stdin, no public submission endpoint or generic CLI', () => {
  const src = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  assert(src.includes('blob@-') && src.includes('http://127.0.0.1:11626/tx'));
  assert(
    !/sendTransaction|https:|--location|--retry-all-errors|process\.argv\[3\]|export /.test(
      src,
    ),
  );
});
test('admission rejection retains safe Core result', async () => {
  const r = report();
  await guarded(
    r,
    () => run(controlled(27, 'reject'), 27, r),
    () => {},
  );
  assert.equal(r.failure.phase, 'admission');
  assert.equal(r.operations[0].rejection.code, 'txBadSeq');
  assert(!r.complete);
});
test('lost acknowledgment is ambiguous', async () => {
  const r = report();
  await guarded(
    r,
    () => run(controlled(27, 'lost'), 27, r),
    () => {},
  );
  assert.equal(r.failure.reason, 'ambiguousAcknowledgment');
});
test('fee processing without refund', async () => {
  const r = await run(controlled(27, 'zero'));
  for (const o of r.operations) {
    assert.equal(o.fees.refund, '0');
    assert.equal(o.fees.parts, null);
  }
});
test('optional resource and rent split reconciled', async () => {
  const r = await run(controlled(27, 'split'));
  assert.deepEqual(r.operations[0].fees.parts, {
    nonRefundable: '300',
    refundableCharged: '200',
    rent: '50',
  });
});
test('missing refund record is fatal', async () =>
  assert.rejects(run(controlled(27, 'missingRefund'))));
test('abort before admission', async () => {
  const api = controlled(),
    controller = new globalThis.AbortController();
  controller.abort();
  await assert.rejects(experiment(f, 27, api, report(), controller.signal));
  assert.equal(api.calls.length, 0);
});
test('enforced creation can omit output auth only', () => {
  const r = estimate('create');
  delete r.results[0].auth;
  simulation(f, 'create', 101, r, false);
  assert.throws(() => simulation(f, 'create', 101, r, true));
});
test('incorrect executable in instance', () => {
  const r = estimate('create'),
    row = r.stateChanges[0],
    le = decode('LedgerEntry', row.after),
    d = le.data.contractData;
  const val = x.ScVal.scvContractInstance(
    new x.ScContractInstance({
      ...d.val.instance,
      executable: x.ContractExecutable.contractExecutableWasm(Buffer.alloc(32)),
    }),
  );
  row.after = enc(
    new x.LedgerEntry({
      ...le,
      data: x.LedgerEntryData.contractData(
        new x.ContractDataEntry({ ...d, val }),
      ),
    }),
  );
  assert.throws(() => simulation(f, 'create', 101, r, true));
});
test('refuse conflicting result plus restored footprint', () => {
  const r = estimate('create');
  r.restorePreamble = {};
  assert.throws(() => simulation(f, 'create', 101, r, true));
});
test('altered body even with unchanged identifier', () => {
  const pre = {
    s: { time: 100, ledger: 100 },
    live: [],
    source: { seqNum: 0n, balance: 100000000n },
  };
  const q = prepare(
    f,
    'upload',
    pre,
    (p) => estimate('upload', 100, p.authMode === 'record'),
    {},
  );
  q.final.body = new x.Transaction({ ...q.final.body, fee: 200 });
  assert.throws(() => authorize(f, pre, 'upload', q, 101));
});
const template = new URL(
  './templates/core-application.yml.txt',
  import.meta.url,
);
const approved =
  'b1b084e10a2290747304ad53ce612ef53abb3bbfbc450fa829c1bafd5f6e0be9';
function checkTemplate(bytes) {
  assert(Buffer.isBuffer(bytes), 'missing R4C template');
  const text = bytes.toString('utf8');
  assert(!/pull_request|push:|continue-on-error|secrets\./.test(text));
  for (const s of [
    'workflow_dispatch:',
    "github.repository == 'Sumanpradhan1706/stellar-revive'",
    "github.actor == 'Sumanpradhan1706'",
    'github.triggering_actor == github.actor',
    "github.ref == 'refs/heads/feat/sr-006d-soroban-host-interoperability'",
    "inputs.approval == 'APPLY-TWO-PRIVATE-TRANSACTIONS'",
    'inputs.reviewed_sha == github.sha',
    'contents: read',
    'persist-credentials: false',
    'github.run_attempt == 1',
    'environment: r4c-independent-approval',
  ])
    assert(text.includes(s), s);
  assert.equal(hash(bytes), approved, 'R4C template digest');
}

const { parse } = createRequire(
  new URL('../../packages/core/package.json', import.meta.url),
)('yaml');
function checkInactive(name, source) {
  assert(!/^core-application\.ya?ml$/i.test(name), name);
  // Check R4C identifiers and direct or working-directory calls, while
  // allowing unrelated dispatch jobs and offline checks.mjs invocations.
  const text = JSON.stringify(parse(source)).replaceAll('\\\\', '/');
  assert(
    !/r4c-independent-approval|APPLY-TWO-PRIVATE-TRANSACTIONS|r4c-private-application|core-application\.ya?ml/i.test(
      text,
    ),
    name,
  );
  const commands = text.replace(/soroban-core-interop\/checks\.mjs/g, '');
  assert(
    !(/soroban-core-interop/i.test(commands) && /\brun\.mjs\b/i.test(commands)),
    name,
  );
}

test('manual workflow forbids automatic matrix execution', () => {
  checkTemplate(readFileSync(template));
  const dir = new URL('../../.github/workflows/', import.meta.url);
  for (const name of readdirSync(dir).filter((s) => /\.ya?ml$/i.test(s)))
    checkInactive(
      name,
      readFileSync(new URL(encodeURIComponent(name), dir), 'utf8'),
    );
});

test('reject missing or byte-modified R4C template', () => {
  assert.throws(() => checkTemplate(undefined), /missing R4C/);
  const changed = Buffer.concat([readFileSync(template), Buffer.from('\n')]);
  assert.throws(() => checkTemplate(changed), /template digest/);
});

for (const guard of [
  'environment: r4c-independent-approval',
  "github.repository == 'Sumanpradhan1706/stellar-revive'",
  "github.actor == 'Sumanpradhan1706'",
  'github.triggering_actor == github.actor',
  'inputs.reviewed_sha == github.sha',
  'github.run_attempt == 1',
]) {
  test('reject removed R4C guard ' + guard, () => {
    const changed = readFileSync(template, 'utf8').replace(guard, '');
    assert.throws(() => checkTemplate(Buffer.from(changed)), {
      message: guard,
    });
  });
}

for (const name of ['core-application.yml', 'core-application.yaml'])
  test('reject active ' + name, () => {
    assert.throws(() => checkInactive(name, 'on: workflow_dispatch'));
  });

test('reject renamed R4C workflow and calls from another job', () => {
  const manual =
    'on: workflow_dispatch\njobs:\n  job:\n    runs-on: ubuntu-latest\n    steps:\n';
  const job = (command) =>
    checkInactive('other.yaml', manual + '      - run: ' + command);
  assert.throws(() =>
    checkInactive('renamed.yml', readFileSync(template, 'utf8')),
  );
  assert.throws(() => job('node tools/soroban-core-interop/run.mjs 27'));
  assert.throws(() =>
    job(
      'node run.mjs 30\n        working-directory: tools/soroban-core-interop',
    ),
  );
  job('node --test tools/soroban-core-interop/checks.mjs');
  job('node tools/soroban-interop/run.mjs');
  job(
    'node --test tools/soroban-core-interop/checks.mjs && node tools/soroban-interop/run.mjs',
  );
});

test('reject a forged complete summary after serialization', async () => {
  const r = report();
  await guarded(
    r,
    () => run(controlled(), 27, r),
    () => {},
  );
  for (const change of [
    (v) => v.operations.pop(),
    (v) => (v.operations[0].fees.refund = '0'),
    (v) => v.operations[1].simulations[2].instructions++,
    (v) => v.operations[0].inclusion.hashes.pop(),
    (v) => (v.cleanup = 'failed'),
  ]) {
    const copy = JSON.parse(JSON.stringify(r));
    change(copy);
    assert.throws(() => verifyReport(copy, contexts.get(r)));
  }
});

const missing = {
  status: 'NOT_FOUND',
  txHash: 'a'.repeat(64),
  latestLedger: 100,
  oldestLedger: 1,
  latestLedgerCloseTime: '12345',
  oldestLedgerCloseTime: '0',
};
async function pollFrames(frames) {
  let reads = 0,
    now = 0;
  await assert.rejects(
    receipt(
      () => {
        const frame = frames[reads++];
        assert(frame);
        return frame;
      },
      { id: missing.txHash },
      '',
      100,
      {},
      signal(),
      () => now,
      async (ms) => {
        now += ms;
      },
    ),
    assert.AssertionError,
  );
  return reads;
}
for (const [key, value] of Object.entries({
  feeBump: true,
  createdAt: '12345',
  applicationOrder: 1,
  ledger: 1,
  txHash: 'b'.repeat(64),
  oldestLedger: 101,
  latestLedger: 99,
  latestLedgerCloseTime: '01',
  oldestLedgerCloseTime: '12346',
  events: { transactionEventsXdr: ['x'] },
  diagnosticEventsXdr: ['x'],
  resultXdr: '',
  envelopeXdr: '',
  resultMetaXdr: '',
  envelopeJson: {},
  extra: null,
}))
  test('NOT_FOUND terminates at first read ' + key, async () =>
    assert.equal(await pollFrames([{ ...missing, [key]: value }]), 1),
  );
for (const contradictory of [
  { createdAt: 0 },
  { feeBump: null },
  { events: null },
  { applicationOrder: -1 },
  { latestLedgerCloseTime: undefined },
  { oldestLedgerCloseTime: undefined },
  { events: { contractEventsXdr: [[]] } },
])
  test(
    'invalid missing representation ' + JSON.stringify(contradictory),
    async () =>
      assert.equal(await pollFrames([{ ...missing, ...contradictory }]), 1),
  );
test('omitted and Go zero defaults can poll until first contradiction', async () => {
  assert.equal(
    await pollFrames([
      missing,
      {
        ...missing,
        feeBump: false,
        ledger: 0,
        applicationOrder: 0,
        createdAt: '0',
        events: {},
      },
      { ...missing, latestLedgerCloseTime: '12346' },
    ]),
    3,
  );
});
for (const status of ['SUCCESS', 'FAILED'])
  for (const [key, value] of Object.entries({
    applicationOrder: 2,
    feeBump: true,
    events: { contractEventsXdr: [['x']] },
    createdAt: '0',
    resultJson: {},
    diagnosticEventsXdr: ['bad'],
    ledger: 100,
    oldestLedgerCloseTime: 'bad',
  })) {
    test(status + ' rejects on first affected read ' + key, async () => {
      const api = controlled(27, status === 'FAILED' ? 'failed' : ''),
        read = api.read,
        r = report();
      let count = 0;
      api.read = (m, p) => {
        const row = read(m, p);
        if (m === 'getTransaction') {
          count++;
          row[key] = value;
        }
        return row;
      };
      await assert.rejects(run(api, 27, r), assert.AssertionError);
      assert.equal(count, 1);
      assert.deepEqual(api.calls, ['upload']);
      assert.equal(r.operations[0].receipt, undefined);
    });
  }
for (const p of [27, 30])
  test('linked empty ledgers before and after P' + p, async () => {
    const api = controlled(p, 'surround'),
      r = report();
    r.context.protocol = p;
    await guarded(
      r,
      () => run(api, p, r),
      () => {},
    );
    assert(r.complete, JSON.stringify(r.failure));
    verifyReport(JSON.parse(JSON.stringify(r)), contexts.get(r));
    assert.equal(r.operations[0].inclusion.hashes.length, 3);
  });
function changedSet(row, fn) {
  const m = decode('LedgerCloseMeta', row.metadataXdr).v2;
  const s = m.txSet.v1TxSet;
  const txSet = x.GeneralizedTransactionSet.v1TxSet(
    new x.TransactionSetV1({ ...s, ...fn(s) }),
  );
  row.metadataXdr = enc(
    x.LedgerCloseMeta.v2(new x.LedgerCloseMetaV2({ ...m, txSet })),
  );
}
function emptyFee(row) {
  changedSet(row, (s) => ({
    phases: [
      s.phases[0],
      x.TransactionPhase.parallelTxsComponent(
        new x.ParallelTxsComponent({ baseFee: 101n, executionStages: [] }),
      ),
    ],
  }));
}
function changedHeader(row, fn) {
  const m = decode('LedgerCloseMeta', row.metadataXdr).v2;
  const h = m.ledgerHeader.header;
  const header = new x.LedgerHeader({ ...h, ...fn(h) });
  const bytes = Buffer.from(hash(header.toXdr()), 'hex');
  row.headerXdr = enc(header);
  row.hash = bytes.toString('hex');
  const ledgerHeader = new x.LedgerHeaderHistoryEntry({
    ...m.ledgerHeader,
    header,
    hash: bytes,
  });
  row.metadataXdr = enc(
    x.LedgerCloseMeta.v2(new x.LedgerCloseMetaV2({ ...m, ledgerHeader })),
  );
}
for (const [name, change] of Object.entries({
  preceding: (rows) => emptyFee(rows[0]),
  subsequent: (rows) => emptyFee(rows[2]),
  commitment: (rows) =>
    changedHeader(rows[0], (h) => ({
      scpValue: new x.StellarValue({
        ...h.scpValue,
        txSetHash: Buffer.alloc(32),
      }),
    })),
  results: (rows) =>
    changedHeader(rows[0], () => ({ txSetResultHash: Buffer.alloc(32) })),
  previous: (rows) =>
    changedHeader(rows[0], () => ({ previousLedgerHash: Buffer.alloc(32) })),
  phase: (rows) =>
    changedSet(rows[0], (s) => ({ phases: [...s.phases, s.phases[0]] })),
  classic: (rows) => {
    const envelope = decode('LedgerCloseMeta', rows[1].metadataXdr).v2.txSet
      .v1TxSet.phases[1].parallelTxsComponent.executionStages[0][0][0];
    const component = x.TxSetComponent.txsetCompTxsMaybeDiscountedFee(
      new x.TxSetComponentTxsMaybeDiscountedFee({
        baseFee: 100n,
        txs: [envelope],
      }),
    );
    changedSet(rows[0], (s) => ({
      phases: [x.TransactionPhase.v0Components([component]), s.phases[1]],
    }));
  },
  soroban: (rows) =>
    changedSet(rows[0], () => ({
      phases: decode('LedgerCloseMeta', rows[1].metadataXdr).v2.txSet.v1TxSet
        .phases,
    })),
  missing: (rows) => rows.pop(),
  duplicate: (rows) => {
    rows[1] = rows[0];
  },
  reordered: (rows) => rows.reverse(),
  time: (rows) => {
    rows[1].ledgerCloseTime = rows[0].ledgerCloseTime;
  },
}))
  test('history refuses ' + name, async () => {
    const api = controlled(27, 'surround'),
      read = api.read,
      r = report();
    let mutated = false;
    api.read = (m, p) => {
      const result = read(m, p);
      if (m === 'getLedgers') {
        change(result.ledgers);
        mutated = true;
      }
      return result;
    };
    await assert.rejects(run(api, 27, r), assert.AssertionError);
    assert(mutated);
    assert.deepEqual(api.calls, ['upload']);
  });

const validSummary = async (p) => {
  const r = report();
  r.context.protocol = p;
  await guarded(
    r,
    () => run(controlled(p, 'split'), p, r),
    () => {},
  );
  const expected = contexts.get(r);
  verifyReport(JSON.parse(JSON.stringify(r)), expected);
  return { r, expected };
};
for (const p of [27, 30])
  test('independent binding and serialized mutations P' + p, async () => {
    const { r, expected } = await validSummary(p);
    assert.throws(() => verifyReport(r));
    for (const [path, value] of Object.entries({
      schema: 'sr4c-application-v1',
      nonce: '3'.repeat(32),
      'context.run': '9',
      'context.sha': 'f'.repeat(40),
      'context.repository': 'x',
      'context.attempt': 2,
      'context.protocol': 29,
      image: undefined,
      'runtime.network': 'bridge',
      'runtime.ports': [80],
      wasm: hash('other'),
      adminFingerprint: hash('other'),
      networkFingerprint: hash('other'),
      cleanup: 'failed',
      extra: 'x',
      'snapshots.1.source': hash('source'),
      'snapshots.1.codeLive': 0,
      'snapshots.1.config': '',
      'snapshots.2.entries.0': '',
      'snapshots.2.instanceLive': null,
      'snapshots.2.time': 10,
      'operations.0.kind': 'create',
      'operations.1.hash': r.operations[0].hash,
      'operations.0.hash': hash('forged'),
      'operations.1.body': hash('forged'),
      'operations.1.submission.sequence': '1',
      'operations.1.submission.authCount': 0,
      'operations.1.submission.minTime': '0',
      'operations.1.submission.maxTime': '0',
      'operations.1.outcome.transaction': 'txFailed',
      'operations.1.outcome.operation': 'failed',
      'operations.0.outcome.returnValue': '',
      'operations.0.outcome.successHash': hash('x'),
      'operations.1.outcome.transactionEvents': 1,
      'operations.1.receipt.status': 'FAILED',
      'operations.1.inclusion.closeTime': '0',
      'operations.0.inclusion.hashes.0': 'x',
      'operations.0.inclusion.ledger': 0,
      'operations.0.simulations.0.mode': 'enforce',
      'operations.1.simulations.0.auth': [],
      'operations.1.simulations.1.inputAuthorization': [],
      'operations.0.simulations.1.instructions': 2,
      'operations.1.simulations.0.writeBytes': -1,
      'operations.0.simulations.3.diskReadBytes': 1,
      'operations.0.simulations.2.transaction': hash('x'),
      'operations.0.simulations.2.unsignedBody': hash('x'),
      'operations.0.simulations.0.requestFee': '90',
      'operations.0.simulations.3.effects': hash('x'),
      'operations.1.simulations.0.readOnly': [],
      'operations.0.simulations.0.readWrite': [],
      'operations.0.simulations.1.resourceXdr':
        r.operations[1].simulations[1].resourceXdr,
      'operations.0.simulations.0.resourceXdr':
        r.operations[0].simulations[0].resourceXdr + ' ',
      'operations.1.comparison.feeDelta': '0',
      'operations.1.comparison.instructionDelta': 99,
      'operations.0.fees.inclusion': '99999',
      'operations.1.fees.resourceCharged': '-1',
      'operations.1.fees.feeCharged': '0600',
      'operations.0.fees.submitted': '609',
      'operations.1.fees.declaredResource': '509',
      'operations.1.fees.sequenceBefore': '2',
      'operations.0.fees.balanceAfter': '12',
      'operations.0.fees.balanceDelta': '600',
      'operations.1.fees.balanceBefore': '1',
      'operations.1.fees.refund': '9',
      'operations.0.fees.parts.rent': '201',
      'operations.1.fees.parts.refundableCharged': '100',
      'operations.0.fees.parts.nonRefundable': '-1',
      'operations.1.constructorState.amount': '9007199254740992',
      'operations.1.constructorState.count': '1',
      'operations.1.constructorState.adminFingerprint': '',
      'operations.1.constructorState.address': 'x',
      'operations.1.constructorState.executable': '',
      'operations.0.write.remainingInclusive': 999,
      'operations.0.write.keyHash': hash('x'),
      'operations.1.write.modified': 0,
      'operations.1.write.entry': hash('x'),
      'operations.1.write.liveUntil': 1,
    })) {
      const copy = JSON.parse(JSON.stringify(r)),
        parts = path.split('.'),
        key = parts.pop();
      const o = parts.reduce((a, k) => a[k], copy);
      if (value === undefined) delete o[key];
      else o[key] = value;
      // Recompute the summary hash so the relationship check itself has to catch the mutation.
      const proofs = copy.operations.map((v) => hash(JSON.stringify(v)));
      assert.throws(
        () => verifyReport(copy, { ...expected, proofs }),
        undefined,
        path,
      );
    }
    const copy = JSON.parse(JSON.stringify(r));
    copy.operations[0].outcome.metadata = hash('changed');
    assert.throws(() => verifyReport(copy, expected));
  });
for (const fault of ['lost', 'reject', 'failed', 'cleanup'])
  test('bounded failure serialization ' + fault, async () => {
    const r = report();
    await guarded(
      r,
      () => run(controlled(27, fault), 27, r),
      () => {
        if (fault === 'cleanup') throw Error(f.network);
      },
    );
    r.failure.payload = f.passphrase;
    r.operations[0].extra = { nested: f.network };
    const expected = contexts.get(r);
    const summary = failureSummary(r, expected);
    const text = JSON.stringify(summary);
    assert(!text.includes(f.passphrase) && !text.includes(f.network));
    verifyFailure(JSON.parse(text), expected);
    for (const extra of [
      { extra: f.network },
      { phase: f.passphrase },
      { reason: 'x'.repeat(4096) },
      { rpcCode: 2147483648 },
      { complete: true },
      { cleanup: 'maybe' },
      { operations: [{ body: 'secret' }] },
      { infrastructure: { stage: 'rpc', method: f.network, attempt: 1 } },
    ])
      assert.throws(() => verifyFailure({ ...summary, ...extra }, expected));
  });
test('no unbound container inspection or expiry gap at final guard', () => {
  const src = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  assert.match(src, /args\[1\] = container/);
  assert(src.indexOf('pending.token = token') > 0);
  const end = src.slice(src.indexOf('apply(wire'), src.indexOf('attempt();'));
  assert(end.lastIndexOf('pending.expiry') > end.lastIndexOf('pending.token'));
});
