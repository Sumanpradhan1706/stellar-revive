import {
  tracker,
  Failure,
  failureReport,
  failureSummary,
} from './diagnostics.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import {
  checkAuth,
  enc,
  decode,
  fixture,
  hash,
  payment,
  sourcePolicy,
  entries,
  unsigned,
  validate,
  stable,
  x,
} from './policy.mjs';
import {
  infrastructure,
  coordinate,
  environment,
  initialize,
  image,
  endpoint,
  identity,
  isolation,
  binaries,
  parse,
  pins,
  response,
  runtime,
  until,
} from './runtime.mjs';
import {
  experiment,
  excludeIdentity,
  isolated,
  series,
  request,
  sanitize,
  verify,
  initial,
  readback,
  missingDiagnostic,
  classify,
} from './experiment.mjs';

const f = fixture('SR4-' + 'a'.repeat(64), Buffer.from('synthetic test bytes')),
  now = 1700000000,
  p = pins[27];
function wire(fee = 500n, cpu = 100, write = [f.code]) {
  const digest = Buffer.from(hash(f.wasm), 'hex');
  const after = new x.LedgerEntry({
    lastModifiedLedgerSeq: 0,
    data: x.LedgerEntryData.contractCode(
      new x.ContractCodeEntry({
        ext: x.ContractCodeEntryExt.v0(),
        hash: digest,
        code: f.wasm,
      }),
    ),
    ext: x.LedgerEntryExt.v0(),
  });
  const data = new x.SorobanTransactionData({
    ext: x.SorobanTransactionDataExt.v0(),
    resourceFee: fee,
    resources: new x.SorobanResources({
      footprint: new x.LedgerFootprint({ readOnly: [], readWrite: write }),
      instructions: cpu,
      diskReadBytes: 0,
      writeBytes: 5000,
    }),
  });
  return {
    latestLedger: 100,
    minResourceFee: String(fee),
    transactionData: enc(data),
    results: [{ auth: [], xdr: enc(x.ScVal.scvBytes(digest)) }],
    stateChanges: [
      { key: enc(f.code), type: 'created', before: null, after: enc(after) },
    ],
  };
}
function observation() {
  const zero = Buffer.alloc(32),
    header = new x.LedgerHeader({
      ledgerVersion: 27,
      previousLedgerHash: zero,
      scpValue: new x.StellarValue({
        txSetHash: zero,
        closeTime: BigInt(now),
        upgrades: [],
        ext: x.StellarValueExt.stellarValueBasic(),
      }),
      txSetResultHash: zero,
      bucketListHash: zero,
      ledgerSeq: 100,
      totalCoins: 0n,
      feePool: 0n,
      inflationSeq: 0,
      idPool: 0n,
      baseFee: 100,
      baseReserve: 5000000,
      maxTxSetSize: 100,
      skipList: [zero, zero, zero, zero],
      ext: x.LedgerHeaderExt.v0(),
    });
  const id = hash(header.toXdr());
  return {
    network: { passphrase: f.passphrase, protocolVersion: 27 },
    version: {
      version: p.rpc,
      commitHash: p.commit,
      captiveCoreVersion: p.core,
      protocolVersion: 27,
    },
    core: {
      network: f.passphrase,
      state: 'Synced!',
      build: p.core,
      ledger: { version: 27, hash: id, num: 100, closeTime: now },
    },
    health: {
      status: 'healthy',
      latestLedger: 100,
      latestLedgerCloseTime: String(now),
    },
    latest: {
      id,
      sequence: 100,
      protocolVersion: 27,
      headerXdr: enc(header),
      closeTime: String(now),
    },
  };
}
test('only the private RPC method list and fixed loopback', () => {
  assert.equal(endpoint('simulateTransaction'), 'http://127.0.0.1:8003/');
  for (const m of [
    'sendTransaction',
    'http://localhost:8003',
    'https://example.org',
    'getHealth?',
  ])
    assert.throws(() => endpoint(m));
});
test('reject public or shared networks', () => {
  for (const s of [
    'Public Global Stellar Network ; September 2015',
    'Test SDF Network ; September 2015',
    'Standalone Network ; February 2017',
  ])
    assert.throws(() => fixture(s, f.wasm));
});
test('private hash, time, header and version binding', () => {
  assert.equal(identity(f, 27, observation(), now).ledger, 100);
  assert.throws(() => identity({ ...f, network: 'x' }, 27, observation(), now));
});
for (const [name, key, change] of [
  ['wrong protocol', 'network', { protocolVersion: 30 }],
  ['wrong binary', 'version', { commitHash: 'x' }],
  ['sync lag', 'health', { latestLedger: 99 }],
  ['stale header', 'latest', { closeTime: now }],
  ['core diverged', 'core', { state: 'Joining' }],
  ['unexpected service', 'network', { friendbotUrl: 'x' }],
]) {
  test(name, () => {
    const r = observation();
    Object.assign(r[key], change);
    assert.throws(() => identity(f, 27, r, now));
  });
}
test('clock and missing state', () => {
  assert.throws(() => identity(f, 27, observation(), now + 31));
  assert.throws(() => entries(f, 100, { latestLedger: 100, entries: [] }));
});
test('exact amd64 and executable pins', () => {
  assert.notEqual(image(27), image(30));
  assert.throws(() => image(28));
  binaries(p.binaries.join('\n'), p);
  assert.throws(() => binaries('wrong', p));
  assert.throws(() => payment(Buffer.alloc(4336)));
});
test('container boundaries', () => {
  const c = {
    Image: 'sha256:' + p.config,
    State: { Running: true },
    Config: {
      User: '65534:65534',
      Labels: { 'org.opencontainers.image.revision': p.revision },
    },
    Mounts: [],
    HostConfig: {
      ReadonlyRootfs: true,
      NetworkMode: 'none',
      NanoCpus: 2000000000,
      Memory: 4294967296,
      MemorySwap: 4294967296,
      LogConfig: { Type: 'none' },
      PidsLimit: 256,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Tmpfs: { '/tmp': 'rw,noexec,nosuid,nodev,size=2g,mode=1777' },
    },
  };
  isolation(c, p);
  assert.throws(() => isolation(c, pins[30]));
  for (const bad of [
    { NetworkMode: 'host' },
    { Privileged: true },
    { Binds: ['/'] },
    { PublishAllPorts: true },
    { Memory: 0 },
  ])
    assert.throws(() =>
      isolation({ ...c, HostConfig: { ...c.HostConfig, ...bad } }, p),
    );
});
test('runtime startup missing Docker', () => {
  assert.throws(
    () =>
      runtime('sr4-1-1-27', 27, f, () => {
        throw Error('no runtime');
      }).start(),
    /no runtime/,
  );
});
test('startup timeout', async () => {
  await assert.rejects(
    until(() => false, 0, 'deadline'),
    /deadline/,
  );
});
for (const error of ['genesis', 'synchronization failure', 'experiment']) {
  test(error + ' triggers cleanup', async () => {
    let cleaned = 0;
    const r = {};
    await assert.rejects(
      isolated(
        {
          start() {
            if (error === 'genesis') throw Error(error);
          },
          cleanup() {
            cleaned++;
          },
        },
        r,
        () => {
          throw Error(error);
        },
      ),
    );
    assert.equal(cleaned, 1);
    assert.equal(r.cleanup, 'complete');
  });
}
for (const s of [
  '{"a":1,"a":2}',
  '{"x":{"a":2,"\\u0061":3}}',
  '{"a":',
  '{"x":9007199254740993}',
  '{"__proto__":{}}',
  '[1.9]',
]) {
  test('strict JSON ' + s, () => assert.throws(() => parse(Buffer.from(s))));
}
test('oversized response, invalid UTF-8 and wrong ID', () => {
  assert.throws(() => parse(Buffer.alloc(262145)));
  assert.throws(() => parse(Buffer.from([255])));
  const body = Buffer.from('{"jsonrpc":"2.0","id":1,"result":{"a":"[]}"}}');
  assert.equal(response(body, 1).a, '[]}');
  assert.throws(() => response(body, 2));
});
test('empty auth still explicitly enforces', () => {
  assert(!('authMode' in request('default', {})));
  assert.equal(request('record', {}).authMode, 'record');
  assert.equal(request('candidate', {}).authMode, 'enforce');
  assert.equal(request('leeway', {}).resourceConfig.instructionLeeway, 200000);
  assert.throws(() => request('reprice', {}));
});
test('body includes original base fee once, sequence and no signatures', () => {
  const tx = unsigned(f, now, 'upload', wire());
  assert.equal(tx.total, '600');
  assert.equal(tx.sequence, '1');
  assert.deepEqual(decode('TransactionEnvelope', tx.wire).v1.signatures, []);
  assert.equal(unsigned(f, now, 'create').total, '100');
});
test('constructor auth exact and nontransferable', () => {
  checkAuth(f, 'create', [enc(f.auth)]);
  checkAuth(f, 'upload', undefined);
  const other = fixture('SR4-' + 'b'.repeat(64), f.wasm);
  for (const values of [
    [],
    [enc(other.auth)],
    [enc(f.auth), enc(f.auth)],
    ['bad'],
  ])
    assert.throws(() => checkAuth(f, 'create', values));
  assert.throws(() => checkAuth(f, 'upload', [enc(f.auth)]));
});
test('genesis sequence and spendable balance', () => {
  const a = new x.AccountEntry({
    accountId: f.account.value.accountId,
    balance: 1000000000000000000n,
    seqNum: 0n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 0, 0, 0),
    signers: [],
    ext: x.AccountEntryExt.v0(),
  });
  sourcePolicy(f, a);
  for (const patch of [{ seqNum: 1n }, { balance: 1n }])
    assert.throws(() =>
      sourcePolicy(f, { ...a, accountId: a.accountId, ...patch }),
    );
});
test('resource decoding and adjustment', () => {
  assert.equal(validate(f, 100, wire(508n, 200100)).instructions, 200100);
  const r = wire();
  delete r.results[0].auth;
  assert.equal(validate(f, 100, r).auth, 'omitted');
});
for (const [name, mutate] of Object.entries({
  repriced: () => wire(550n),
  drift: () => wire(500n, 101),
  footprint: () => wire(500n, 100, [f.instance]),
  state: (r) => {
    r.stateChanges[0].type = 'updated';
    return r;
  },
  surplus: (r) => {
    r.results[0].auth = [enc(f.auth)];
    return r;
  },
  restoration: (r) => ({ ...r, restorePreamble: {} }),
  fee: () => wire(1000001n),
  resources: () => wire(500n, 50000001),
  fraction: (r) => ({ ...r, minResourceFee: 500 }),
  events: (r) => ({ ...r, events: ['bad'] }),
})) {
  test('reject ' + name, () => {
    const r = mutate(wire());
    assert.throws(() => {
      validate(f, 100, r);
      stable(wire(), r);
    });
  });
}
test('frozen series and stop at first repeat mismatch', () => {
  const time = Math.floor(Date.now() / 1000);
  for (const drift of [false, true]) {
    const out = { rows: [] };
    let calls = 0;
    const work = () =>
      series(
        f,
        {
          rpc(method, p) {
            assert.equal(method, 'simulateTransaction');
            calls++;
            return calls <= 2
              ? wire()
              : p.resourceConfig
                ? wire(520n, 200101)
                : wire(drift && calls === 4 ? 511n : 510n, 101);
          },
        },
        out,
        { time, ledger: 100 },
      );
    if (drift) {
      assert.throws(work);
      assert.equal(calls, 4);
    } else {
      assert.equal(work().final.total, '610');
      assert.equal(calls, 6);
      assert.equal(out.recordMatchesEnforcement, false);
    }
  }
});
test('never export the passphrase or genesis seed', () => {
  excludeIdentity(hash(f.network), f);
  for (const value of [
    f.network,
    f.passphrase,
    Buffer.from(f.network, 'hex').toString('base64'),
  ])
    assert.throws(() => excludeIdentity(value, f));
});
test('no credentials or signable artifacts', () => {
  for (const key of ['transaction', 'seed', 'signatures', 'password'])
    assert.throws(() => sanitize({ [key]: 'x' }));
  assert(
    !JSON.stringify(sanitize({ error: 'private detail' })).includes(
      'private detail',
    ),
  );
  assert.throws(() => sanitize({ x: 'S' + 'A'.repeat(55) }));
});
test('no runtime submission or image startup script', () => {
  const sh = readFileSync(new URL('./bootstrap.sh', import.meta.url), 'utf8');
  assert(
    !/sendTransaction|friendbot|\/start\b|get-settings-upgrade-txs|https:\/\//i.test(
      sh,
    ),
  );
  assert.equal(sh.match(/TESTING_SOROBAN_HIGH_LIMIT_OVERRIDE=true/g).length, 2);
});
function ledgerRows() {
  const root = new x.AccountEntry({
    accountId: f.account.value.accountId,
    balance: 1000000000000000000n,
    seqNum: 0n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 0, 0, 0),
    signers: [],
    ext: x.AccountEntryExt.v0(),
  });
  const c = x.ConfigSettingEntry;
  const settings = [
    c.configSettingContractMaxSizeBytes(128000),
    c.configSettingContractComputeV0(
      new x.ConfigSettingContractComputeV0({
        ledgerMaxInstructions: 25000000000n,
        txMaxInstructions: 250000000n,
        feeRatePerInstructionsIncrement: 100n,
        txMemoryLimit: 40000000,
      }),
    ),
    c.configSettingContractLedgerCostV0(
      new x.ConfigSettingContractLedgerCostV0({
        ledgerMaxDiskReadEntries: 10000,
        ledgerMaxDiskReadBytes: 10000000,
        ledgerMaxWriteLedgerEntries: 10000,
        ledgerMaxWriteBytes: 320000000,
        txMaxDiskReadEntries: 100,
        txMaxDiskReadBytes: 100000,
        txMaxWriteLedgerEntries: 100,
        txMaxWriteBytes: 3200000,
        feeDiskReadLedgerEntry: 5000n,
        feeWriteLedgerEntry: 20000n,
        feeDiskRead1Kb: 1000n,
        sorobanStateTargetSizeBytes: 32000000000n,
        rentFee1KbSorobanStateSizeLow: 1000n,
        rentFee1KbSorobanStateSizeHigh: 10000n,
        sorobanStateRentFeeGrowthFactor: 1,
      }),
    ),
    c.configSettingContractHistoricalDataV0(
      new x.ConfigSettingContractHistoricalDataV0({ feeHistorical1Kb: 100n }),
    ),
    c.configSettingContractEventsV0(
      new x.ConfigSettingContractEventsV0({
        txMaxContractEventsSizeBytes: 100000,
        feeContractEvents1Kb: 200n,
      }),
    ),
    c.configSettingContractBandwidthV0(
      new x.ConfigSettingContractBandwidthV0({
        ledgerMaxTxsSizeBytes: 50000000,
        txMaxSizeBytes: 500000,
        feeTxSize1Kb: 2000n,
      }),
    ),
    c.configSettingStateArchival(
      new x.StateArchivalSettings({
        maxEntryTtl: 10000,
        minTemporaryTtl: 100,
        minPersistentTtl: 4000,
        persistentRentRateDenominator: 1n,
        tempRentRateDenominator: 1n,
        maxEntriesToArchive: 10,
        liveSorobanStateSizeWindowSampleSize: 30,
        liveSorobanStateSizeWindowSamplePeriod: 64,
        evictionScanSize: 1,
        startingEvictionScanLevel: 1,
      }),
    ),
  ];
  return [
    x.LedgerEntryData.account(root),
    ...settings.map((s) => x.LedgerEntryData.configSetting(s)),
  ].map((data, i) => ({
    key: f.keys[i ? i + 2 : 0],
    xdr: enc(data),
    extXdr: enc(x.LedgerEntryExt.v0()),
    lastModifiedLedgerSeq: 1,
  }));
}
test('pinned configuration, vacant instance and code absence', () => {
  const rows = ledgerRows();
  assert.equal(entries(f, 100, { latestLedger: 100, entries: rows }).length, 8);
  for (const key of [enc(f.code), enc(f.instance)])
    assert.throws(() =>
      entries(f, 100, { latestLedger: 100, entries: [...rows, { key }] }),
    );
  rows[1].xdr = enc(
    x.LedgerEntryData.configSetting(
      x.ConfigSettingEntry.configSettingContractMaxSizeBytes(2000),
    ),
  );
  assert.throws(() => entries(f, 100, { latestLedger: 100, entries: rows }));
});
test('controlled two-ledger pipeline, negative controls and exact final reuse', async () => {
  let ledger = 0;
  const out = { rows: [], snapshots: [] };
  const env = {
    snapshot: async (after) => {
      ledger = after ? 101 : 100;
      return {
        ledger,
        time: Math.floor(Date.now() / 1000),
        id: String(ledger),
      };
    },
    rpc(method, params) {
      if (method === 'getLedgerEntries')
        return { entries: ledgerRows(), latestLedger: ledger };
      assert.equal(method, 'simulateTransaction');
      const stage = out.rows.at(-1).stage;
      if (stage === 'missingCode')
        return {
          error: 'HostError: Error(Storage, MissingValue)',
          events: [missingDiagnostic(f)],
          latestLedger: ledger,
        };
      return {
        ...wire(500n, params.resourceConfig ? 200100 : 100),
        latestLedger: ledger,
      };
    },
  };
  await experiment(f, env, out);
  assert.equal(out.rows[6].inputAuth.length, 1);
  assert.equal(out.rows[7].sequence, '2');
  assert.equal(out.rows[8].wire.error.category, 'Error(Storage, MissingValue)');
  assert.equal(out.rows[9].bodyHash, out.rows[3].bodyHash);
  assert.equal(out.nextLedger.feeDelta, '0');
});

function sample(protocol = 27, n = 100, time = now, prev = Buffer.alloc(32)) {
  const v = observation(),
    pin = pins[protocol];
  const h = decode('LedgerHeader', v.latest.headerXdr);
  const header = new x.LedgerHeader({
    ...h,
    ledgerSeq: n,
    previousLedgerHash: prev,
    ledgerVersion: protocol,
    scpValue: new x.StellarValue({ ...h.scpValue, closeTime: BigInt(time) }),
  });
  const id = hash(header.toXdr());
  v.latest = {
    sequence: n,
    closeTime: String(time),
    protocolVersion: protocol,
    headerXdr: enc(header),
    id,
  };
  v.network.protocolVersion = protocol;
  v.version = {
    version: pin.rpc,
    commitHash: pin.commit,
    protocolVersion: protocol,
    captiveCoreVersion: pin.core,
  };
  v.core.build = pin.core;
  v.core.ledger = { num: n, version: protocol, closeTime: time, hash: id };
  v.health = {
    status: 'healthy',
    latestLedger: n,
    latestLedgerCloseTime: String(time),
  };
  return v;
}
const missingWire = () => ({
  latestLedger: 100,
  error: 'HostError: Error(Storage, MissingValue)',
  events: [missingDiagnostic(f)],
});
const clone = globalThis.structuredClone;
async function complete(protocol) {
  const binding = {
    protocol,
    run: '123',
    attempt: '1',
    sha: 'a'.repeat(40),
    repository: 'Sumanpradhan1706/stellar-revive',
    nonce: hash(String(protocol)).slice(0, 32),
  };
  const witness = {
    cleanup: 'unverified',
    responses: [],
    commitments: [],
    snapshots: [],
  };
  const ctx = { binding, f, witness, controlled: true };
  const r = initial(binding, f, true);
  const start = Math.floor(Date.now() / 1000) - 2;
  const a = sample(protocol, 100, start),
    b = sample(protocol, 101, start + 1, Buffer.from(a.latest.id, 'hex'));
  let ledger;
  const env = {
    witness,
    commitments: witness.commitments,
    start() {
      return infrastructure(pins[protocol]);
    },
    cleanup() {},
    snapshot(after) {
      const v = after ? b : a;
      ledger = v.latest.sequence;
      return coordinate(
        f,
        protocol,
        v.core,
        '21.321',
        () => v.latest.headerXdr,
        () => v,
      );
    },
    rpc(method, params) {
      if (method === 'getLedgerEntries')
        return { entries: ledgerRows(), latestLedger: ledger };
      const result =
        r.rows.at(-1).stage === 'missingCode'
          ? missingWire()
          : {
              ...wire(500n, params.resourceConfig ? 200100 : 100),
              latestLedger: ledger,
            };
      witness.commitments.push(
        hash(
          JSON.stringify({
            id: witness.commitments.length + 1,
            jsonrpc: '2.0',
            result,
          }),
        ),
      );
      return result;
    },
  };
  await isolated(env, r, async () => {
    await experiment(f, env, r);
    assert.throws(() => verify(r, ctx));
    readback(Buffer.from(JSON.stringify(r) + '\n'), ctx, 'beforeCleanup');
  });
  return { r, ctx };
}
for (const protocol of [27, 30]) {
  test(
    'current run, complete evidence and isolated conclusions ' + protocol,
    async () => {
      const { r, ctx } = await complete(protocol);
      readback(Buffer.from(JSON.stringify(r) + '\n'), ctx);
      assert.throws(() => verify(r, { ...ctx, controlled: false }));
      for (const patch of [
        { rows: [] },
        { accepted: true },
        { production: 'passed' },
        { application: 'passed' },
        { creation: 'passed' },
        { optionB: 'unverified' },
      ])
        assert.throws(() => verify({ ...r, ...patch }, ctx));
    },
  );
}
const mutations = {
  resourceXdr: (r) => (r.rows[0].wire.transactionData = 'not XDR'),
  fee: (r) => (r.rows[0].wire.minResourceFee = '555'),
  decoded: (r) => r.rows[3].decoded.instructions++,
  total: (r) => (r.rows[4].total = '999'),
  body: (r) => (r.rows[1].bodyHash = hash('other')),
  digest: (r) => (r.rows[2].sanitizedDigest = hash('other')),
  response: (r) => (r.rows[9].responseHash = hash('raw')),
  protocol: (r) => (r.binding.protocol = 28),
  run: (r) => (r.binding.run = '1'),
  attempt: (r) => (r.binding.attempt = '3'),
  commit: (r) => (r.binding.sha = hash('sha').slice(0, 40)),
  repository: (r) => (r.binding.repository = 'other'),
  nonce: (r) => (r.binding.nonce = '1'.repeat(32)),
  pins: (r) => (r.pins.rpc = 'unknown'),
  wasm: (r) => (r.wasm = '0'.repeat(64)),
  limits: (r) => r.runtime.cpus++,
  incomplete: (r) => delete r.snapshots[0].validator,
  header: (r) => (r.snapshots[1].headerXdr = 'bad'),
  source: (r) => r.snapshots[0].entries.shift(),
  settings: (r) => r.snapshots[1].entries.pop(),
  duplicate: (r) => (r.rows[4] = r.rows[3]),
  missing: (r) => r.rows.pop(),
  contradiction: (r) => (r.nextLedger.feeDelta = '1'),
  auth: (r) => (r.rows[6].inputAuth = []),
  mode: (r) => (r.rows[1].mode = 'enforce'),
  resourceConfig: (r) => r.rows[5].config.instructionLeeway++,
  classification: (r) => (r.rows[8].simulator = 'returned estimate'),
  noDiagnostic: (r) => delete r.rows[8].wire.events,
  cleanup: (r) => (r.cleanup = 'failed'),
  unknown: (r) => (r.private = 'bad'),
  partial: (r) => (r.schema = 'sr4-failure-v1'),
};
for (const [name, mutate] of Object.entries(mutations))
  test('serialized mutation ' + name, async () => {
    const { r, ctx } = await complete(27);
    mutate(r);
    assert.throws(() => readback(Buffer.from(JSON.stringify(r) + '\n'), ctx));
  });
test('semantic validation survives recomputed commitments', async () => {
  const { r, ctx } = await complete(30);
  for (const row of r.rows.filter((x) => x.wire.transactionData)) {
    row.wire.transactionData = 'AAAA';
    row.sanitizedDigest = hash(JSON.stringify(row.wire));
    ctx.witness.responses[r.rows.indexOf(row)] = clone(row.wire);
  }
  assert.throws(() => verify(r, ctx));
});
for (const [name, extra] of Object.entries({
  generic: { error: 'internal configuration failure' },
  prefix: { error: 'unrelated HostError: Error(Storage, MissingValue)' },
  noProof: { events: [] },
  wrongWasm: { events: [missingDiagnostic({ wasm: Buffer.from('wrong') })] },
  conflict: { events: [missingDiagnostic(f), missingDiagnostic(f)] },
  success: { results: wire().results },
  estimate: { transactionData: wire().transactionData },
  price: { minResourceFee: '10' },
  state: { stateChanges: wire().stateChanges },
  auth: { auth: null },
  rpc: { error: 'Could not unmarshal transaction' },
  opaque: { events: [Buffer.from('unreviewed').toString('base64')] },
}))
  test('negative attribution ' + name, () =>
    assert.throws(() =>
      classify(f, 'missingCode', { ...missingWire(), ...extra }, 30),
    ),
  );
test('no transfer of missing code rejection to upload', () => {
  for (const stage of ['sequence', 'surplus'])
    assert.throws(() => classify(f, stage, missingWire(), 27));
});
function acquire(before, v, opts = {}) {
  return coordinate(
    f,
    27,
    before.core,
    opts.pid ?? '1.2',
    opts.frozen ?? (() => v.latest.headerXdr),
    opts.read ?? (() => v),
    opts.signal,
    opts.ms ?? 1500,
    () => now,
  );
}
test('stable stop and one linked advancement', async () => {
  const v = sample(),
    next = sample(27, 101, now, Buffer.from(v.latest.id, 'hex'));
  assert.equal((await acquire(v, v)).validator.movement, 0);
  assert.equal((await acquire(v, next)).validator.movement, 1);
  await assert.rejects(acquire(v, sample(27, 102)));
});
for (const component of ['core', 'health', 'latest'])
  test('bounded lag ' + component, async () => {
    const v = sample(),
      lag = sample(27, 99);
    let calls = 0;
    await acquire(v, v, {
      read: () => (calls++ ? v : { ...v, [component]: lag[component] }),
    });
    assert.equal(calls, 2);
  });
test('boundary must remain frozen', async () => {
  const v = sample();
  let n = 0;
  await assert.rejects(
    acquire(v, v, { frozen: () => (n++ ? 'changed' : v.latest.headerXdr) }),
  );
  await assert.rejects(acquire(v, v, { pid: 'wrong' }));
  await assert.rejects(acquire(v, v, { ms: 0 }), /timeout/);
  await assert.rejects(
    acquire(v, v, { signal: { aborted: true } }),
    /cancelled/,
  );
  await assert.rejects(
    acquire({ ...v, core: { ...v.core, network: 'untrusted' } }, v),
  );
  await assert.rejects(
    acquire(v, { ...v, latest: { ...v.latest, id: hash('bad') } }),
  );
});
test('private input only on stdin', () => {
  const calls = [];
  initialize(
    (cmd, data) => {
      calls.push(cmd);
      assert.equal(data, f.passphrase + '\n');
    },
    (args) => calls.push(args),
    'sr4-1-1-27',
    f,
    27,
  );
  assert(!JSON.stringify(calls).includes(f.passphrase));
  assert(calls[0].includes('umask 077') && calls[0].includes('set -C'));
});
test('no implicit proxy, token, cloud or user environment', () => {
  const vars = [
    'HOME=/tmp',
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'REVISION=' + p.revision,
  ];
  environment(vars, p);
  for (const key of [
    'HTTP_PROXY',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
    'GITHUB_TOKEN',
    'AWS_SECRET_ACCESS_KEY',
    'EXTRA',
    'BASH_ENV',
    'HOME',
  ])
    assert.throws(
      () => environment([...vars, key + '=private'], p),
      /invalidConfiguration/,
    );
});
test('nested, escaped and opaque diagnostics', () => {
  for (const item of [
    { credentials: 'x' },
    { note: '\\u0053' + 'a'.repeat(55) },
    JSON.parse('{"\\u0074oken":"x"}'),
  ])
    assert.throws(() => sanitize({ nested: [item] }));
  assert.throws(() =>
    validate(f, 100, { ...wire(), events: [missingDiagnostic(f)] }),
  );
});
test('failure before first row, cleanup and bounded reason', async () => {
  const trace = tracker(30),
    r = {};
  const env = {
    start() {
      throw Error(f.passphrase);
    },
    cleanup() {
      throw Error(f.network);
    },
  };
  await assert.rejects(
    isolated(env, r, () => {}),
    (e) => {
      const detail = trace.describe(e);
      assert.equal(detail.stage, 'dependencies');
      assert.equal(detail.reason, 'unknownFailure');
      excludeIdentity(JSON.stringify(detail), f);
      return e.message === f.passphrase;
    },
  );
  assert.equal(r.cleanup, 'failed');
  await assert.rejects(
    isolated({ ...env, start() {}, at: trace.at }, r, () => {}),
    /cleanupFailed/,
  );
  assert.equal(trace.describe(new Failure('exit', 7)).stage, 'cleanup');
  assert.throws(() => trace.at(f.network));
});

for (const action of ['resume', 'suspension', 'interruption', 'identity'])
  test('process failure ' + action + ' forces removal', async () => {
    const v = sample(),
      calls = [];
    const env = runtime('sr4-1-1-27', 27, f, (args, input) => {
      calls.push(args);
      if (args[0] === 'rm' || args[0] === 'ps') return '';
      const cmd = args.at(-1);
      if (cmd.endsWith('/info'))
        return Buffer.from(JSON.stringify({ info: v.core }));
      if (input)
        return Buffer.from(
          JSON.stringify({ id: 1, jsonrpc: '2.0', result: v.health }) + '\n200',
        );
      if (
        cmd.includes('kill -CONT') ||
        (cmd.includes('kill -STOP') && action === 'suspension')
      )
        throw Error('forced failure');
      if (cmd.includes('kill -STOP') && action === 'identity') return '2.3';
      if (cmd.includes('read -r p born')) return '1.2';
      if (args.includes('sqlite3')) throw new Failure('cancelled');
      return '';
    });
    const r = {};
    await assert.rejects(
      isolated({ ...env, start() {} }, r, () =>
        env.snapshot(action === 'resume' ? 100 : 0),
      ),
      new RegExp(
        {
          interruption: 'cancelled',
          identity: 'identityMismatch',
          resume: 'resume',
          suspension: 'suspension',
        }[action],
      ),
    );
    assert.equal(r.cleanup, 'complete');
    assert(calls.some((a) => a[0] === 'rm' && a[1] === '-f'));
  });

test('protocol 30 milliseconds require exact numeric Core evidence', () => {
  const v = sample(30);
  const header = decode('LedgerHeader', v.latest.headerXdr);
  const closeTimeMs = now * 1000 + 987;
  const ext = x.StellarValueExt.stellarValueSignedMs(
    new x.StellarValueSignedMsValue({
      closeTimeMs: BigInt(closeTimeMs),
      lcValueSignature: new x.LedgerCloseValueSignature({
        nodeId: f.account.value.accountId,
        signature: Buffer.alloc(64),
      }),
    }),
  );
  const h = new x.LedgerHeader({
    ...header,
    scpValue: new x.StellarValue({ ...header.scpValue, ext }),
  });
  v.latest.headerXdr = enc(h);
  v.core.ledger.hash = v.latest.id = hash(h.toXdr());
  v.core.ledger.closeTimeMs = closeTimeMs;
  assert.equal(identity(f, 30, v, now).time, now);
  v.core.ledger.closeTimeMs++;
  assert.throws(() => identity(f, 30, v, now));
});
test('outer extension absence and key ordering fail closed', () => {
  const rows = ledgerRows();
  delete rows[1].extXdr;
  for (const items of [rows, ledgerRows().reverse()])
    assert.throws(() => entries(f, 100, { entries: items, latestLedger: 100 }));
});
test('bootstrap binds explicit validator and only reads private file', () => {
  const sh = readFileSync(new URL('./bootstrap.sh', import.meta.url), 'utf8');
  assert(
    sh.includes('VALIDATORS=["$public"]') &&
      sh.includes('read -r network < /tmp/private/network'),
  );
  assert(!sh.includes('NETWORK_PASSPHRASE="$1"'));
});
test('no retry after malformed lag evidence', async () => {
  const v = sample(),
    bad = sample(27, 99);
  bad.latest.closeTime = '0';
  let attempts = 0;
  await assert.rejects(acquire(v, v, { read: () => (attempts++ ? v : bad) }));
  assert.equal(attempts, 1);
});

// Controlled fixtures only. No Docker, HTTP or live private network.
const emptyStore = 'data stores are not initialized';
const emptyDB = '[-32603] ' + emptyStore + ': DB is empty';
const fault = (message, code = -32603) => ({ code, message });
const controlledBinding = (protocol) => ({
  protocol,
  sha: 'a'.repeat(40),
  nonce: 'b'.repeat(32),
  run: '1',
  attempt: '1',
  repository: 'Sumanpradhan1706/stellar-revive',
});
function controlledRuntime({
  protocol = 27,
  stop = 1,
  error = fault('opaque'),
  status = 200,
  cleanup = false,
  transport,
  mutate,
} = {}) {
  const v = sample(protocol, 100, Math.floor(Date.now() / 1000)),
    trace = tracker(protocol),
    calls = [];
  mutate?.(v);
  const env = runtime(
    'sr4-1-1-' + protocol,
    protocol,
    f,
    (args, input) => {
      const cmd = args.at(-1);
      if (args[0] === 'rm' && cleanup) throw Error(f.passphrase);
      if (cmd.endsWith('/info'))
        return Buffer.from(JSON.stringify({ info: v.core }));
      if (input) {
        const { id, method, params } = JSON.parse(input);
        calls.push(method);
        if (method !== 'simulateTransaction') assert.deepEqual(params, {});
        if (transport) throw transport;
        const result = {
          getHealth: v.health,
          getLatestLedger: v.latest,
          getNetwork: v.network,
          getVersionInfo: v.version,
        }[method];
        return Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            ...(id === stop ? { error } : { result }),
          }) +
            '\n' +
            status,
        );
      }
      if (cmd.includes('read -r p born')) return '1.2';
      if (args.includes('sqlite3')) return v.latest.headerXdr;
      return '';
    },
    trace,
  );
  async function fail(after = 0, work = () => env.snapshot(after)) {
    const report = { rows: [] };
    try {
      await isolated({ ...env, start() {} }, report, work);
    } catch (e) {
      return failureReport(controlledBinding(protocol), trace, e, report);
    }
    assert.fail('expected controlled rejection');
  }
  return { env, trace, calls, fail };
}
for (const [stop, after, method, phase] of [
  [1, 0, 'getHealth', 'initial-readiness'],
  [1, 99, 'getHealth', 'post-resume-readiness'],
  [2, 0, 'getHealth', 'frozen-health'],
  [3, 0, 'getLatestLedger', 'frozen-latest'],
  [4, 0, 'getNetwork', 'network-identity'],
  [5, 0, 'getVersionInfo', 'version-identity'],
])
  test('controlled failure at ' + phase, async () => {
    const { fail, calls } = controlledRuntime();
    const r =
      stop === 1 ? await fail(after) : await controlledRuntime({ stop }).fail();
    const d = r.failure;
    assert.equal(d.phase, phase);
    assert.equal(d.method, method);
    assert.equal(d.ordinal, stop);
    assert.equal(d.reason, 'internalError');
    assert.equal(d.rpcCode, -32603);
    assert.equal(d.httpStatus, 200);
    assert.equal(d.attempt, 1);
    assert(d.remainingMs >= 0);
    assert(d.milestones.validatorReady);
    if (after) assert(d.milestones.resumed);
    if (stop > 1)
      assert(
        d.milestones.suspended &&
          d.milestones.frozenRead &&
          d.milestones.captiveSynced &&
          d.milestones.healthy,
      );
    if (stop === 3) {
      assert(d.milestones.latestReached);
      assert.equal(d.lastMethod, 'getHealth');
    }
    if (stop === 1) assert.deepEqual(calls, ['getHealth']);
  });
for (const [reason, error, i] of [
  ['invalidParameters', fault('params', -32602)],
  ['methodUnavailable', fault('method', -32601)],
  ['unsupportedServerError', fault('busy', -32000)],
  ['internalError', fault(emptyStore + ': unexpected')],
  ['internalError', fault('unexpected ' + emptyDB)],
  ['malformedError', { code: -32603, message: {} }],
  ['malformedError', { code: '-32603', message: emptyDB }],
  ['malformedError', { ...fault(emptyDB), extra: 1 }],
  ['internalError', { ...fault(emptyDB), data: { nested: f.passphrase } }],
  [
    'staleLedger',
    fault(
      '[-32603] latency (31s) since last known ledger closed is too high (>30s)',
    ),
  ],
]
  .entries()
  .map(([i, row]) => [...row, i])) {
  test('controlled terminal ' + reason + ' ' + i, async () => {
    const { fail, calls } = controlledRuntime({ error });
    const r = await fail();
    assert.equal(r.failure.reason, reason);
    assert.equal(
      r.failure.rpcCode,
      Number.isInteger(error.code) ? error.code : undefined,
    );
    assert.equal(calls.length, 1);
    assert.equal(r.failure.transients, 0);
    excludeIdentity(JSON.stringify(r), f);
  });
}
for (const protocol of [27, 30]) {
  for (const [message, reason] of [
    [emptyStore, 'startupUnavailable'],
    ['[-32603] ' + emptyStore, 'startupUnavailable'],
    [emptyDB, 'ingestionUnavailable'],
    [emptyStore + ': DB is empty', 'ingestionUnavailable'],
  ])
    test('controlled P' + protocol + ' ' + message, () => {
      assert.throws(
        () =>
          response(
            Buffer.from(
              JSON.stringify({ jsonrpc: '2.0', id: 1, error: fault(message) }),
            ),
            1,
            'getHealth',
            'initial-readiness',
            protocol,
          ),
        { message: reason, rpcCode: -32603 },
      );
    });
  test(
    'controlled P' + protocol + ' empty store then synchronized',
    async () => {
      const { env, calls } = controlledRuntime({
        protocol,
        error: fault(emptyDB),
      });
      const result = await env.snapshot();
      assert.equal(result.ledger, 100);
      assert.deepEqual(calls, [
        'getHealth',
        'getHealth',
        'getHealth',
        'getLatestLedger',
        'getNetwork',
        'getVersionInfo',
      ]);
    },
  );
  test('controlled P' + protocol + ' historical failure projection', () => {
    const historical = {
      schema: 'sr4-failure-v1',
      binding: controlledBinding(protocol),
      failure: {
        protocol,
        stage: 'rpc',
        reason: 'simulatorFailure',
        elapsedMs: protocol === 27 ? 3137 : 8238,
      },
      accepted: false,
      cleanup: 'complete',
      completedResponses: 0,
    };
    assert.deepEqual(failureSummary(historical), {
      protocol,
      stage: 'rpc',
      phase: null,
      method: null,
      rpcCode: null,
      reason: 'simulatorFailure',
      accepted: false,
      cleanup: 'complete',
    });
    assert.throws(() => failureSummary({ ...historical, accepted: true }));
  });
}
for (const [stop, after, message, reason] of [
  [1, 99, emptyDB, 'ingestionUnavailable'],
  [2, 0, emptyDB, 'ingestionUnavailable'],
  [3, 0, emptyDB, 'internalError'],
  [3, 0, 'could not get latest ledger sequence', 'ledgerUnavailable'],
])
  test('no retry ' + stop + ' ' + after + ' ' + reason, async () => {
    const { fail, calls } = controlledRuntime({ stop, error: fault(message) });
    assert.equal((await fail(after)).failure.reason, reason);
    assert.equal(calls.length, stop);
  });
for (const [body, reason] of [
  ['{"jsonrpc":"2.0","id":1,"error":{},"result":{}}', 'invalidEnvelope'],
  ['{"jsonrpc":"2.0","id":2,"result":{}}', 'idMismatch'],
  ['{"jsonrpc":"2.0","id":1,"id":1,"result":{}}', 'invalidEnvelope'],
  ['{', 'invalidEnvelope'],
])
  test('controlled envelope ' + body, () =>
    assert.throws(() => response(Buffer.from(body), 1), { message: reason }),
  );
test('controlled wrong phase or method', () => {
  const trace = tracker(27);
  assert.throws(() => trace.begin('getLatestLedger', 1, 'initial-readiness'));
  assert.throws(() => trace.begin('other', 1, 'initial-readiness'));
});
test('controlled simulator method cannot retry health outage', async () => {
  const { fail, env, calls } = controlledRuntime({ error: fault(emptyDB) });
  const r = await fail(0, () => {
    env.at('candidate', 'candidate');
    env.rpc('simulateTransaction', {}, 'candidate');
  });
  assert.equal(r.failure.reason, 'internalError');
  assert.deepEqual(calls, ['simulateTransaction']);
});
test('controlled HTTP before JSON', async () => {
  const r = await controlledRuntime({
    status: 503,
    error: fault(emptyDB),
  }).fail();
  assert.equal(r.failure.httpStatus, 503);
  assert.equal(r.failure.reason, 'httpFailure');
  assert.equal(r.failure.rpcCode, undefined);
});
for (const [transport, reason] of [
  [new Failure('timeout'), 'timeout'],
  [Error(f.passphrase), 'transport'],
])
  test('controlled ' + reason, async () => {
    const r = await controlledRuntime({ transport }).fail();
    assert.equal(r.failure.reason, reason);
    excludeIdentity(JSON.stringify(r), f);
  });
test('controlled primary and cleanup failure survive serialization', async () => {
  const r = await controlledRuntime({
    cleanup: true,
    error: fault(f.passphrase),
  }).fail();
  const bytes = JSON.stringify(r);
  excludeIdentity(bytes, f);
  assert.equal(r.schema, 'sr4-failure-v2');
  assert.equal(r.completedResponses, 0);
  assert.equal(r.cleanup, 'failed');
  assert.equal(r.failure.reason, 'internalError');
  assert.equal(failureSummary(JSON.parse(bytes)).method, 'getHealth');
  assert.equal(r.accepted, false);
});
test('controlled shared deadline and repeated transient exhaustion', async () => {
  let ticks = 0;
  const trace = tracker(27, () => ticks);
  await assert.rejects(
    until(
      (n) => {
        trace.at('rpc', 'initial-readiness');
        trace.begin('getHealth', n, 'initial-readiness');
        trace.transient(new Failure('ingestionUnavailable', undefined, -32603));
        ticks += 100;
        return false;
      },
      1000,
      new Failure('readinessExhausted'),
      undefined,
      {
        trace,
        now: () => ticks,
        sleep: async (ms) => {
          ticks += ms;
        },
      },
    ),
    (e) => {
      const d = trace.describe(e);
      assert.equal(d.transients, 3);
      assert.equal(d.rpcCode, -32603);
      assert.equal(d.attempt, 3);
      assert.equal(d.remainingMs, 0);
      return d.reason === 'readinessExhausted';
    },
  );
});
test('controlled cancellation during readiness', async () => {
  const controller = new globalThis.AbortController();
  await assert.rejects(
    until(
      () => {
        controller.abort();
        return true;
      },
      500,
      'timeout',
      controller.signal,
    ),
    /cancelled/,
  );
});
test('controlled history truncation and milestones', () => {
  const trace = tracker(27);
  trace.mark('validatorReady', 10);
  for (let n = 1; n <= 515; n++) {
    trace.poll(n, 100000);
    trace.at('rpc', 'initial-readiness');
    trace.begin('getHealth', n, 'initial-readiness');
    trace.http(200);
    trace.transient(new Failure('startupUnavailable', undefined, -32603));
  }
  const r = failureReport(
    controlledBinding(27),
    trace,
    new Failure('readinessExhausted'),
  );
  assert(r.failure.history.length <= 24 && r.failure.history.length > 1);
  assert(Buffer.byteLength(JSON.stringify(r.failure.history)) <= 6144);
  assert(Buffer.byteLength(JSON.stringify(r)) <= 8192);
  assert.equal(r.failure.transients, 515);
  assert(r.failure.milestones.validatorReady);
  assert.equal(r.failure.history.at(-1).ordinal, 515);
});
test('controlled resume regression fails before polling', async () => {
  const { fail, calls } = controlledRuntime();
  assert.equal((await fail(101)).failure.reason, 'ledgerRegression');
  assert.equal(calls.length, 0);
});
