import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  artifactDigest,
  changeTrustIntent,
  trustlineQuery,
  createPlan,
  parseBlueprint,
  prepareChangeTrust,
  verifyPrepared,
  prepareTransaction,
  transactionIntent,
  reserveRecord,
  transition,
  decodeRecord,
  encodeRecord,
  submitCreation,
  reconcileCreation,
  type CreationServices,
  verifyTransaction,
} from '../core/src/index.js';
import { transactionJournal } from '../../apps/cli/src/journal.js';
import {
  transactionAdapter as adapter,
  trustEvidence,
  creationGateway,
  lifecycleTransport,
} from './src/index.js';
const now = 1800000000;
const holder = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 45)),
  issuer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 46));
const h = holder.publicKey(),
  i = issuer.publicKey();
const seq = '9007199254740993';
const options = {
  source: 'customer',
  asset: 'store',
  limit: '922337203685.4775807',
  maxFeeStroops: '200',
  validForSeconds: 120,
};
function config(code = 'ShopUSD', project = 'demo', alias = 'customer') {
  const yaml = `version: 1
network: testnet
project: ${project}
accounts: [{name: ${alias}}, {name: bank}]
assets: [{name: store, code: ${code}, issuer: bank}]
trustlines: [{account: ${alias}, asset: store}]`;
  const plan = createPlan(parseBlueprint(yaml));
  const bindings = JSON.stringify({
    version: 1,
    network: 'testnet',
    project,
    accounts: { [alias]: h, bank: i },
  });
  const intent = changeTrustIntent(
    plan,
    bindings,
    { ...options, source: alias },
    adapter.valid,
  );
  return { yaml, plan, bindings, intent };
}
const base = config();
function header(ledger = 100, parent = new Uint8Array(32)) {
  const zeros = new Uint8Array(32);
  const v = new xdr.LedgerHeader({
    ledgerVersion: 30,
    ledgerSeq: ledger,
    previousLedgerHash: parent,
    txSetResultHash: zeros,
    bucketListHash: zeros,
    scpValue: new xdr.StellarValue({
      txSetHash: zeros,
      closeTime: BigInt(now + ledger - 101),
      upgrades: [],
      ext: xdr.StellarValueExt.stellarValueBasic(),
    }),
    totalCoins: 0n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 0n,
    baseFee: 100,
    baseReserve: 5000000,
    maxTxSetSize: 100,
    skipList: [zeros, zeros, zeros, zeros],
    ext: xdr.LedgerHeaderExt.v0(),
  });
  return {
    sequence: ledger,
    protocolVersion: 30,
    closeTime: now + ledger - 101,
    headerXdr: v.toXdr('base64'),
    id: createHash('sha256').update(v.toXdr()).digest('hex'),
  };
}
function fixture(c = base) {
  const { intent, plan, bindings } = c;
  const e = {
    state: 'present' as const,
    address: h,
    sequence: seq,
    balanceStroops: '15000200',
    ledger: 100,
    closeTime: now - 1,
    baseFeeStroops: '100',
    baseReserveStroops: '5000000',
    masterWeight: 1,
    low: 1,
    medium: 1,
    extraSigners: 0 as const,
    liabilities: '0' as const,
    sponsorship: false as const,
    subentries: 0 as const,
    issuerFlags: 1,
    issuerAddress: i,
    code: intent.code,
    assetType: intent.assetType,
    lineState: 'absent' as const,
    headerHash: header().id,
  };
  const p = prepareChangeTrust(intent, e, now, adapter);
  const tx = TransactionBuilder.fromXdr(p.unsignedXdr, Networks.TESTNET);
  tx.sign(holder);
  const signed = tx.toXdr(),
    artifact = JSON.stringify(p) + '\n',
    digest = artifactDigest(artifact);
  return {
    e,
    p,
    input: { plan, bindings, signed, artifact, digest },
    approval: {
      network: 'testnet' as const,
      submit: true as const,
      hash: p.hash,
      digest,
    },
  };
}
let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'sr004c-'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now * 1000);
  vi.stubGlobal('fetch', () => {
    throw new Error('Disabled');
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(cwd, { recursive: true, force: true });
});
function account(
  k: Keypair,
  patch: Partial<ConstructorParameters<typeof xdr.AccountEntry>[0]> = {},
) {
  const accountId = k.xdrPublicKey();
  const entry = new xdr.AccountEntry({
    accountId,
    balance: 15000200n,
    seqNum: BigInt(seq),
    numSubEntries: 0,
    inflationDest: null,
    flags: k === issuer ? 1 : 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 1, 1, 1),
    signers: [],
    ext: xdr.AccountEntryExt.v0(),
    ...patch,
  });
  return {
    key: xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })).toXdr(
      'base64',
    ),
    xdr: xdr.LedgerEntryData.account(entry).toXdr('base64'),
    lastModifiedLedgerSeq: 99,
  };
}
function line(limit = 9223372036854775807n, flags = 0) {
  const accountId = holder.xdrPublicKey(),
    asset = new Asset(base.intent.code, i).toTrustLineXdrObject();
  return {
    key: xdr.LedgerKey.trustline(
      new xdr.LedgerKeyTrustLine({ accountId, asset }),
    ).toXdr('base64'),
    xdr: xdr.LedgerEntryData.trustline(
      new xdr.TrustLineEntry({
        accountId,
        asset,
        flags,
        limit,
        balance: 0n,
        ext: xdr.TrustLineEntryExt.v0(),
      }),
    ).toXdr('base64'),
    lastModifiedLedgerSeq: 99,
  };
}
function reads(
  entries: (ReturnType<typeof account> & { extXdr?: string })[] = [
    account(issuer),
    account(holder),
  ],
  head = header(),
  latestLedger = 100,
) {
  const methods: string[] = [];
  vi.stubGlobal('fetch', async (_: string, opts: RequestInit) => {
    const { method, id, params } = JSON.parse(String(opts.body));
    methods.push(method);
    const result =
      method === 'getNetwork'
        ? { passphrase: Networks.TESTNET, protocolVersion: 30 }
        : method === 'getLatestLedger'
          ? head
          : method === 'getLedgerEntries' &&
              params.keys.length === 3 &&
              params.keys.includes(line().key)
            ? { entries, latestLedger }
            : null;
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  return methods;
}
it('constructs one classic operation with exact signed-int64 limit, next sequence and distinct code widths', () => {
  for (const code of ['Ab12', 'ShopUSD']) {
    const { p, input } = fixture(config(code));
    const env = xdr.TransactionEnvelope.fromXdr(p.unsignedXdr, 'base64');
    if (env.type !== 'envelopeTypeTx') throw new Error();
    const { tx } = env.v1;
    expect(tx.seqNum).toBe(9007199254740994n);
    expect(tx.operations).toHaveLength(1);
    const op = tx.operations[0]!.body;
    if (op.type !== 'changeTrust') throw new Error();
    expect(op.changeTrustOp.limit).toBe(9223372036854775807n);
    expect(op.changeTrustOp.line.toXdr('base64')).toBe(
      new Asset(code, i).toChangeTrustXdrObject().toXdr('base64'),
    );
    expect(
      verifyPrepared(input.artifact, input.digest, input.signed, now, adapter)
        .hash,
    ).toBe(p.hash);
    expect(() =>
      verifyTransaction(
        input.artifact,
        input.digest,
        input.signed,
        now,
        adapter,
      ),
    ).toThrow();
  }
});
it('accepts a single ten-millionth, rejects deletion, implicit, noncanonical and overflowing limits', () => {
  const select = (limit: string) =>
    changeTrustIntent(
      base.plan,
      base.bindings,
      { ...options, limit },
      adapter.valid,
    );
  expect(select('0.0000001').limitUnits).toBe('1');
  for (const value of [
    '',
    '0',
    '-1',
    '00.2',
    '1.0',
    '.1',
    '1.00000001',
    '1e1',
    '922337203685.4775808',
    ' 1',
  ])
    expect(() => select(value)).toThrow();
});
it('requires the declared holder-asset pair and distinct valid bindings', () => {
  for (const patch of [
    { source: 'bank' },
    { source: 'missing' },
    { asset: 'other' },
    { maxFeeStroops: '10001' },
    { validForSeconds: 301 },
  ])
    expect(() =>
      changeTrustIntent(
        base.plan,
        base.bindings,
        { ...options, ...patch },
        adapter.valid,
      ),
    ).toThrow();
  for (const accounts of [
    { customer: h },
    { bank: i },
    { customer: i, bank: i },
  ]) {
    expect(() =>
      changeTrustIntent(
        base.plan,
        JSON.stringify({ ...JSON.parse(base.bindings), accounts }),
        options,
        adapter.valid,
      ),
    ).toThrow();
  }
});
it('rejects unsupported holder evidence, stale observations and a one-stroop reserve shortfall', () => {
  const { e } = fixture();
  for (const patch of [
    { balanceStroops: '15000199' },
    { baseFeeStroops: '201' },
    { medium: 2 },
    { low: 2 },
    { extraSigners: 1 },
    { liabilities: '1' },
    { sponsorship: true },
    { subentries: 1 },
    { lineState: 'present' },
    { issuerFlags: 8 },
    { issuerAddress: h },
    { code: 'SHOPUSD' },
    { closeTime: now - 31 },
    { sequence: '9223372036854775807' },
  ])
    expect(() =>
      prepareChangeTrust(base.intent, { ...e, ...patch }, now, adapter),
    ).toThrow();
});
it('checks both identities and line absence in a single bounded batch before the matching header', async () => {
  const methods = reads();
  expect(await trustEvidence(trustlineQuery(base.intent))).toEqual(fixture().e);
  expect(methods).toEqual([
    'getNetwork',
    'getLedgerEntries',
    'getLatestLedger',
  ]);
  for (const rows of [
    [account(holder)],
    [account(issuer)],
    [account(holder), account(issuer), line()],
    [account(holder, { numSubEntries: 1 }), account(issuer)],
    [account(holder), account(issuer, { flags: 8 })],
    [account(holder), { ...account(issuer), xdr: account(holder).xdr }],
  ]) {
    reads(rows);
    await expect(trustEvidence(trustlineQuery(base.intent))).rejects.toThrow();
  }
  reads(undefined, header(101));
  await expect(trustEvidence(trustlineQuery(base.intent))).rejects.toThrow();
});
it('requires exact digest, canonical artifact, unexpired validity and a single holder signature', () => {
  const { input, p } = fixture();
  const verify = (signed: string) =>
    verifyPrepared(input.artifact, input.digest, signed, now, adapter);
  expect(() => verify(p.unsignedXdr)).toThrow();
  for (const [key, pass] of [
    [issuer, Networks.TESTNET],
    [holder, 'other network'],
  ] as const) {
    const tx = TransactionBuilder.fromXdr(p.unsignedXdr, pass);
    tx.sign(key);
    expect(() => verify(tx.toXdr())).toThrow();
  }
  const dup = TransactionBuilder.fromXdr(input.signed, Networks.TESTNET);
  dup.sign(holder);
  expect(() => verify(dup.toXdr())).toThrow();
  expect(() =>
    verifyPrepared(input.artifact, '0'.repeat(64), input.signed, now, adapter),
  ).toThrow();
  expect(() =>
    verifyPrepared(
      input.artifact,
      input.digest,
      input.signed,
      p.maxTime,
      adapter,
    ),
  ).toThrow();
  for (const text of [
    input.artifact.replace('"version":2', '"version":1'),
    input.artifact.replace('"version":2', '"version":2,"version":2'),
    input.artifact.replace('ShopUSD', 'SHOPUSD'),
  ])
    expect(() =>
      verifyPrepared(text, artifactDigest(text), input.signed, now, adapter),
    ).toThrow();
});
it('rejects newly signed substitutions of issuer, code, operation, limit, sequence and count', () => {
  const { p, input } = fixture();
  const other = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 47)).publicKey();
  const op = Operation.changeTrust({
    asset: new Asset('ShopUSD', i),
    limit: options.limit,
  });
  for (const [sequence, ops] of [
    [
      seq,
      [
        Operation.changeTrust({
          asset: new Asset('ShopUSD', other),
          limit: options.limit,
        }),
      ],
    ],
    [
      seq,
      [
        Operation.changeTrust({
          asset: new Asset('SHOPUSD', i),
          limit: options.limit,
        }),
      ],
    ],
    [
      seq,
      [Operation.changeTrust({ asset: new Asset('ShopUSD', i), limit: '1' })],
    ],
    [seq, [Operation.createAccount({ destination: i, startingBalance: '10' })]],
    ['9007199254740994', [op]],
    [seq, [op, op]],
  ] as const) {
    const builder = new TransactionBuilder(new Account(h, sequence), {
      networkPassphrase: Networks.TESTNET,
      fee: '200',
      timebounds: { minTime: p.minTime, maxTime: p.maxTime },
    });
    for (const operation of ops) builder.addOperation(operation);
    const changed = builder.build();
    changed.sign(holder);
    expect(() =>
      verifyPrepared(
        input.artifact,
        input.digest,
        changed.toXdr(),
        now,
        adapter,
      ),
    ).toThrow();
  }
});

const preparedPath = '.stellar-transactions/line.prepared.json',
  signedPath = '.stellar-transactions/line.signed.xdr';
async function workspace(dir: string) {
  await mkdir(join(dir, '.stellar-transactions'));
  await writeFile(join(dir, 'project.yaml'), base.yaml);
  await writeFile(join(dir, 'public.json'), base.bindings);
  await writeFile(
    join(dir, '.gitignore'),
    '.stellar-transactions/\n.revive/\n',
  );
  if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0)
    throw new Error();
}
const url = (path: string) => JSON.stringify(pathToFileURL(resolve(path)).href);
const offline = `
 import https from 'node:https';
 import {syncBuiltinESMExports} from 'node:module';
 import {readFileSync} from 'node:fs';
 globalThis.fetch=https.request=()=>process.exit(99);
 syncBuiltinESMExports();
 const {runCli}=await import(${url('apps/cli/dist/cli.js')});
 const input=JSON.parse(readFileSync(0,'utf8'));
 Date.now=()=>${now}*1000;
 const io={out:s=>process.stdout.write(s),err:()=>{}};
`;
function child(args: string[], harness: string, data: object) {
  const r = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', offline + harness],
    {
      cwd,
      encoding: 'utf8',
      input: JSON.stringify({ args, ...data }),
      timeout: 15000,
    },
  );
  return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
}
it('runs compiled prepare and verify offline, rejects mixed selectors, missing limit and overwrite', async () => {
  await workspace(cwd);
  const f = fixture();
  const args = [
    'prepare-transaction',
    'project.yaml',
    '--operation',
    'change-trust',
    '--source',
    'customer',
    '--bindings',
    'public.json',
    '--asset',
    'store',
    '--max-fee-stroops',
    '200',
    '--valid-for-seconds',
    '120',
    '--out',
    preparedPath,
    '--json',
  ];
  const run = (a: string[]) =>
    child(
      a,
      'process.exitCode=await runCli(input.args,io,undefined,undefined,undefined,async()=>input.e);',
      { e: f.e },
    );
  expect(run(args).status).toBe(1);
  const full = [...args, '--limit', options.limit];
  expect(run([...full, '--starting-balance', '10']).status).toBe(1);
  const prepared = run(full);
  expect(prepared.status).toBe(0);
  expect(JSON.parse(prepared.out)).toMatchObject({
    hash: f.p.hash,
    digest: f.input.digest,
    issuerApprovalRequired: true,
    submitted: false,
  });
  expect(run(full).status).toBe(1);
  expect(await readFile(join(cwd, preparedPath), 'utf8')).toBe(
    f.input.artifact,
  );
  await writeFile(join(cwd, signedPath), f.input.signed);
  const verified = run([
    'verify-transaction',
    preparedPath,
    '--signed',
    signedPath,
    '--digest',
    f.input.digest,
    '--json',
  ]);
  expect(verified.status).toBe(0);
  expect(JSON.parse(verified.out).state).toBe('signed-verified');
  expect(verified.out + verified.err).not.toContain(f.input.signed);
}, 60000);

type Fixture = ReturnType<typeof fixture>;
function outcome(f: Fixture, status = 'SUCCESS') {
  const ok = status !== 'FAILED';
  const op =
    status === 'wrong-operation'
      ? xdr.OperationResultTr.createAccount(
          xdr.CreateAccountResult.createAccountSuccess(),
        )
      : xdr.OperationResultTr.changeTrust(
          ok && status !== 'contradiction'
            ? xdr.ChangeTrustResult.changeTrustSuccess()
            : xdr.ChangeTrustResult.changeTrustLowReserve(),
        );
  const results = [xdr.OperationResult.opInner(op)];
  const result = new xdr.TransactionResult({
    feeCharged: 100n,
    result: ok
      ? xdr.TransactionResultResult.txSuccess(results)
      : xdr.TransactionResultResult.txFailed(results),
    ext: xdr.TransactionResultExt.v0(),
  });
  const range = {
    oldestLedger: 1,
    oldestLedgerCloseTime: '1',
    latestLedger: 103,
    latestLedgerCloseTime: now + 5,
    txHash: f.p.hash,
  };
  if (status === 'NOT_FOUND') return { ...range, status };
  return {
    ...range,
    status: ok ? 'SUCCESS' : 'FAILED',
    ledger: 101,
    createdAt: String(now + 1),
    applicationOrder: 1,
    feeBump: false,
    envelopeXdr: status === 'unsigned' ? f.p.unsignedXdr : f.input.signed,
    resultXdr: result.toXdr('base64'),
  };
}
function pair(f: Fixture) {
  return {
    source: f.e,
    destination: { address: i, state: 'present', ledger: 100 },
    headerHash: f.e.headerHash,
    previousHash: '0'.repeat(64),
  };
}
function observedLine(flags = 0) {
  const q = trustlineQuery(base.intent);
  return new Map([
    [
      q.id,
      {
        ...q,
        state: 'present' as const,
        ledger: 103,
        lastModifiedLedgerSeq: 101,
        balance: '0',
        limit: base.intent.limitUnits,
        buyingLiabilities: '0',
        sellingLiabilities: '0',
        sponsorship: 'unavailable' as const,
        flags,
      },
    ],
  ]);
}
function setup(f: Fixture, status = 'SUCCESS', dir = cwd) {
  const journal = transactionJournal(join(dir, '.revive'));
  const calls: string[] = [];
  const gateway = creationGateway(() => {
    throw new Error('Real requester disabled');
  });
  const rpc = lifecycleTransport(async (req) => {
    calls.push(req.method);
    if (req.method === 'sendTransaction') {
      const record = (await journal.latest(h))?.record;
      if (
        record?.version !== 3 ||
        record.state !== 'submission-uncertain' ||
        record.hash !== f.p.hash ||
        record.signedDigest !== artifactDigest(f.input.signed)
      )
        throw new Error();
      if (status === 'loss') throw new Error('sensitive-body');
      return JSON.stringify({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          hash: f.p.hash,
          status: 'PENDING',
          latestLedger: 100,
          latestLedgerCloseTime: now - 1,
        },
      });
    }
    return JSON.stringify({
      jsonrpc: '2.0',
      id: req.id,
      result: outcome(f, status),
    });
  });
  const services: CreationServices = {
    adapter,
    journal,
    ...gateway,
    observe: async () => pair(f),
    trustlines: async () => observedLine(),
    dispatch: (p, signed, _approval, record, signal) =>
      rpc.send(signed, p.hash, signal, record),
    history: rpc.history,
  };
  return { services, journal, calls, gateway };
}
it('previews the exact declared line and never creates a dispatch claim on preview or invalid authorization', async () => {
  const f = fixture(),
    { services, calls, journal, gateway } = setup(f);
  services.observe = gateway.observe;
  const methods = reads();
  expect(await submitCreation(f.input, undefined, services)).toMatchObject({
    exit: 0,
    state: 'preview-ready',
    operation: 'ChangeTrust',
    hash: f.p.hash,
    holder: h,
    issuer: i,
    code: 'ShopUSD',
    assetType: 'credit_alphanum12',
    limitUnits: base.intent.limitUnits,
    maxFeeStroops: '200',
    maxTime: now + 120,
    issuerFlags: 1,
    requests: 0,
  });
  for (const patch of [
    { hash: '0'.repeat(64) },
    { digest: '0'.repeat(64) },
    { submit: false },
    { extra: true },
  ]) {
    expect(
      (
        await submitCreation(
          f.input,
          { ...f.approval, ...patch } as typeof f.approval,
          services,
        )
      ).exit,
    ).toBe(1);
  }
  for (const patch of [
    { plan: config('SHOPUSD').plan },
    { bindings: config('ShopUSD', 'other').bindings },
    { signed: f.p.unsignedXdr },
    { digest: '0'.repeat(64) },
  ]) {
    expect(
      (await submitCreation({ ...f.input, ...patch }, f.approval, services))
        .exit,
    ).toBe(1);
  }
  expect(methods).toEqual([
    'getNetwork',
    'getLedgerEntries',
    'getLatestLedger',
  ]);
  expect(await journal.latest(h)).toBeUndefined();
  expect(calls).toEqual([]);
});
it('publishes uncertainty, sends once, confirms matching ChangeTrust XDR and separately observes authorization', async () => {
  const f = fixture(),
    { services, journal, calls, gateway } = setup(f);
  services.observe = gateway.observe;
  const methods = reads();
  const report = await submitCreation(f.input, f.approval, services);
  expect(report).toMatchObject({
    state: 'confirmed-success',
    exit: 0,
    ledger: 101,
    requests: 1,
    lineState: 'present',
    lineLedger: 103,
    lineAuthorized: false,
    observedLimitUnits: f.p.intent.limitUnits,
  });
  expect(methods.filter((m) => m === 'getLedgerEntries')).toHaveLength(2);
  expect((await journal.find(f.p.hash))?.record).toMatchObject({
    version: 3,
    state: 'confirmed-success',
    sequence: '9007199254740994',
  });
  services.trustlines = async () => observedLine(1);
  expect(await reconcileCreation(f.p.hash, services)).toMatchObject({
    state: 'confirmed-success',
    lineAuthorized: true,
    requests: 0,
  });
  services.trustlines = async () => observedLine(3);
  expect(await reconcileCreation(f.p.hash, services)).toMatchObject({
    state: 'confirmed-success',
    lineState: 'unknown',
  });
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  expect(calls).toEqual(['sendTransaction', 'getTransaction']);
});
it('requires inner ChangeTrust failure evidence and never reports failed inclusion as a successful write', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f, 'FAILED');
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    state: 'confirmed-failure',
    exit: 4,
    requests: 1,
  });
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'confirmed-failure',
  );
  expect(calls).toEqual(['sendTransaction', 'getTransaction']);
});
it('retains uncertainty across malformed, wrong-operation, contradictory or unattributed observations after restart', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f, 'loss');
  const r = await submitCreation(f.input, f.approval, services);
  expect(r).toMatchObject({ exit: 3, state: 'outcome-unknown', requests: 1 });
  expect(JSON.stringify(r)).not.toContain('sensitive-body');
  expect(JSON.stringify(r)).not.toContain(f.input.signed);
  expect(calls).toEqual(['sendTransaction']);
  expect((await submitCreation(f.input, f.approval, services)).state).toBe(
    'source-reserved',
  );
  vi.setSystemTime((now + 500) * 1000);
  for (const status of [
    'wrong-operation',
    'contradiction',
    'unsigned',
    'NOT_FOUND',
  ]) {
    const restart = setup(f, status);
    expect(await reconcileCreation(f.p.hash, restart.services)).toMatchObject({
      requests: 0,
      exit: 3,
      state:
        status === 'NOT_FOUND' ? 'present-unattributed' : 'outcome-unknown',
    });
    expect(restart.calls).toEqual(['getTransaction']);
    expect((await journal.latest(h))?.record.state).toBe(
      'submission-uncertain',
    );
  }
  const restart = setup(f);
  expect((await reconcileCreation(f.p.hash, restart.services)).state).toBe(
    'confirmed-success',
  );
  expect(restart.calls).toEqual(['getTransaction']);
});
it('blocks existing or conflicting lines before reservation and records a line appearing under the claim', async () => {
  const f = fixture(),
    { services, calls, journal, gateway } = setup(f);
  services.observe = gateway.observe;
  for (const [limit, reason] of [
    [1n, 'trustline-limit-conflict'],
    [BigInt(base.intent.limitUnits), 'trustline-present'],
  ] as const) {
    reads([account(holder), account(issuer), line(limit)]);
    expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
      exit: 2,
      state: 'present-unattributed',
      reason,
      requests: 0,
    });
    expect(await journal.latest(h)).toBeUndefined();
  }
  let n = 0;
  services.observe = async (...args) =>
    ++n === 1 ? pair(f) : gateway.observe(...args);
  expect((await submitCreation(f.input, f.approval, services)).requests).toBe(
    0,
  );
  expect(await reconcileCreation(f.p.hash, services)).toMatchObject({
    stage: 'final-inspection',
    state: 'blocked',
    reason: 'trustline-present',
    exit: 3,
  });
  expect(calls).toEqual([]);
});
it('rechecks issuer policy, reserve, holder authority, identity, sequence and expiry after publication', async () => {
  const f = fixture();
  for (const [patch, reason] of [
    [{ issuerFlags: 0 }, 'issuer-policy'],
    [{ medium: 2 }, 'source-authorization'],
    [{ masterWeight: 0 }, 'source-authorization'],
    [{ balanceStroops: '15000199' }, 'balance-reserve'],
    [{ sequence: '9007199254740995' }, 'source-sequence'],
    [{ issuerAddress: h }, 'source-unavailable'],
    [{ ledger: 99 }, 'ledger-regression'],
    [{}, 'authorization-expired'],
  ] as const) {
    vi.setSystemTime(now * 1000);
    const dir = await mkdtemp(join(cwd, 'case-'));
    const { services, journal, calls } = setup(f, 'SUCCESS', dir);
    let reads = 0;
    services.observe = async () => {
      if (++reads === 1) return pair(f);
      if (reason === 'authorization-expired')
        vi.setSystemTime(f.p.maxTime * 1000);
      return {
        ...pair(f),
        source: { ...f.e, ...patch },
        destination: { ...pair(f).destination, ...patch },
      };
    };
    expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
      stage: 'final-inspection',
      exit: 2,
      reason,
      requests: 0,
    });
    expect((await journal.latest(h))?.record).toMatchObject({
      state: 'blocked',
      version: 3,
      diagnostic: { reason },
    });
    expect(calls).toEqual([]);
  }
});

function legacy() {
  const c = config('USD', 'earlier', 'operator');
  const intent = transactionIntent(
    c.plan,
    c.bindings,
    {
      source: 'operator',
      destination: 'bank',
      startingBalance: '1',
      maxFeeStroops: '200',
      validForSeconds: 120,
    },
    adapter.valid,
  );
  const f = fixture();
  const e = { ...f.e, balanceStroops: '30000000' };
  const source = {
    state: e.state,
    address: h,
    sequence: seq,
    balanceStroops: e.balanceStroops,
    ledger: 100,
    closeTime: now - 1,
    baseFeeStroops: '100',
    baseReserveStroops: '5000000',
    masterWeight: 1,
    low: 1,
    medium: 1,
    subentries: 0,
    extraSigners: 0,
    liabilities: '0',
    sponsorship: false,
  } as const;
  const p = prepareTransaction(intent, source, now, adapter);
  const tx = TransactionBuilder.fromXdr(p.unsignedXdr, Networks.TESTNET);
  tx.sign(holder);
  const artifact = JSON.stringify(p) + '\n',
    digest = artifactDigest(artifact),
    signed = tx.toXdr();
  const record = reserveRecord(p, digest, signed, source);
  return {
    record,
    source,
    input: { plan: c.plan, bindings: c.bindings, digest, signed, artifact },
    approval: { ...f.approval, digest, hash: p.hash },
  };
}

it('protects a historical v1 block across aliases and operations, preserving bytes and the unknown reason', async () => {
  const f = fixture(),
    old = legacy(),
    { journal, services, calls } = setup(f);
  const reserved = await journal.append(undefined, old.record);
  const blocked = await journal.append(
    reserved,
    transition(old.record, 'blocked'),
  );
  const bytes = encodeRecord(blocked.record);
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    exit: 2,
    state: 'source-reserved',
    reason: 'unknown-historical-cause',
    requests: 0,
  });
  expect(encodeRecord((await journal.latest(h))!.record)).toBe(bytes);
  expect(calls).toEqual([]);
});
it('rejects v3 downgrade, altered intent and diagnostic removal, including records with recomputed checksums', () => {
  const f = fixture();
  const r = reserveRecord(f.p, f.input.digest, f.input.signed, f.e);
  const parse = (data: unknown) =>
    decodeRecord(
      JSON.stringify({ data, checksum: artifactDigest(JSON.stringify(data)) }) +
        '\n',
      h,
      undefined,
      adapter,
    );
  expect(parse(r)).toEqual(r);
  for (const data of [
    { ...r, version: 1 },
    { ...r, version: 2 },
    { ...r, intent: { ...r.intent, limitUnits: '1' } },
    { ...r, intent: { ...r.intent, code: 'SHOPUSD' } },
    {
      ...r,
      diagnostic: { stage: 'reservation', reason: 'journal-publication' },
    },
  ])
    expect(() => parse(data)).toThrow();
  expect(() => encodeRecord(transition(r, 'blocked'))).toThrow();
  expect(encodeRecord(r)).not.toContain(f.input.signed);
});
it('keeps a v3 reservation when its publication acknowledgement is lost, barring a later CreateAccount', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f);
  services.journal = {
    ...journal,
    append: async (...args) => {
      await journal.append(...args);
      throw new Error('private');
    },
  };
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    exit: 2,
    reason: 'journal-publication',
    requests: 0,
  });
  const old = legacy();
  const restart = setup(f);
  restart.services.observe = async () => ({
    ...pair(f),
    destination: { ...pair(f).destination, state: 'absent' },
    source: old.source,
  });
  expect(
    await submitCreation(old.input, old.approval, restart.services),
  ).toMatchObject({ state: 'source-reserved', exit: 2, requests: 0 });
  expect((await journal.latest(h))?.record.state).toBe('reserved');
  expect(calls.concat(restart.calls)).toEqual([]);
});

it('races independent CreateAccount and ChangeTrust processes for one public source', async () => {
  const f = fixture(),
    old = legacy();
  const runner =
    offline +
    `
 const {submitCreation}=await import(${url('packages/core/dist/index.js')});
 const {transactionJournal}=await import(${url('apps/cli/dist/journal.js')});
 const {transactionAdapter}=await import(${url('packages/stellar-adapter/dist/index.js')});
 const report=await submitCreation(input.input,input.approval,{
   adapter:transactionAdapter,journal:transactionJournal(),observe:async()=>input.pair,
   dispatch:async()=>{throw new Error('lost')}
 });
 process.stdout.write(String(report.requests));
 `;
  function run(data: object) {
    return new Promise<string>((resolve, reject) => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', runner], {
        cwd,
        timeout: 20000,
      });
      let out = '';
      p.stdout.on('data', (s) => {
        out += s;
      });
      p.once('error', reject);
      p.once('close', (code) =>
        code === 0 ? resolve(out) : reject(new Error('Process failed')),
      );
      p.stdin.end(JSON.stringify(data));
    });
  }
  const counts = await Promise.all([
    run({
      ...old,
      pair: {
        ...pair(f),
        destination: { ...pair(f).destination, state: 'absent' },
        source: old.source,
      },
    }),
    run({ ...f, pair: pair(f) }),
  ]);
  expect(counts.sort()).toEqual(['0', '1']);
  expect((await setup(f).journal.latest(h))?.record.state).toBe(
    'submission-uncertain',
  );
}, 35000);

it('reacquires all three keys on a linked advance, rejects a fork and bounds repeated split reads', async () => {
  const f = fixture(),
    { services, gateway, calls } = setup(f);
  services.observe = gateway.observe;
  const next = header(101, Uint8Array.from(Buffer.from(f.e.headerHash, 'hex')));
  const methods = reads(undefined, next);
  let round = 0;
  services.observe = async (...args) => {
    if (++round === 1) return gateway.observe(...args);
    return {
      ...pair(f),
      headerHash: next.id,
      previousHash: f.e.headerHash,
      source: { ...f.e, ledger: 101, headerHash: next.id, closeTime: now },
      destination: { ...pair(f).destination, ledger: 101 },
    };
  };
  expect(await submitCreation(f.input, undefined, services)).toMatchObject({
    state: 'preview-ready',
    ledger: 101,
  });
  expect(round).toBe(2);
  expect(methods).toEqual([
    'getNetwork',
    'getLedgerEntries',
    'getLatestLedger',
  ]);
  services.observe = gateway.observe;
  reads(undefined, header(101));
  expect((await submitCreation(f.input, f.approval, services)).reason).toBe(
    'header-integrity',
  );
  vi.setSystemTime((now + 3) * 1000);
  let count = 0,
    previous = header();
  services.observe = async (...args) => {
    const parent = previous.id;
    previous = header(101 + count, Uint8Array.from(Buffer.from(parent, 'hex')));
    reads(undefined, previous, 100 + count++);
    return gateway.observe(...args);
  };
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    reason: 'ledger-transition',
    requests: 0,
    exit: 2,
  });
  expect(count).toBe(3);
  expect(calls).toEqual([]);
});
it('rejects contradictory issuer evidence, stale plan IDs and a follow-up below the confirmed history tip', async () => {
  const f = fixture(),
    { services } = setup(f);
  for (const row of [
    account(issuer, { seqNum: -1n }),
    { ...account(issuer), error: 'conflict' },
  ]) {
    reads([account(holder), row]);
    await expect(trustEvidence(trustlineQuery(base.intent))).rejects.toThrow();
  }
  const { plan } = config();
  for (const step of plan.steps) {
    if (step.type === 'asset') step.config.name = 'other';
    if (step.type === 'trustline') step.config.asset = 'other';
  }
  expect(
    (await submitCreation({ ...f.input, plan }, f.approval, services)).exit,
  ).toBe(1);
  services.trustlines = async () => {
    const m = observedLine(1);
    for (const r of m.values()) r.ledger = 102;
    return m;
  };
  const report = await submitCreation(f.input, f.approval, services);
  expect(report).toMatchObject({
    state: 'confirmed-success',
    lineState: 'unknown',
    limitUnits: base.intent.limitUnits,
  });
  expect(report.lineAuthorized).toBeUndefined();
});

const cliHarness = `
 let n=0;
 const fake={
 observe:async()=>{
   if(++n===2&&input.crash==='before')process.exit(81);
   return input.pair;
 },
 trustlines:async()=>new Map(input.lines),
 destination:async()=>process.exit(95),
 exchange:async req=>{
   if(req.method==='sendTransaction'){
     if(input.crash==='after')process.exit(82);
     process.exit(96);
   }
   return JSON.stringify({jsonrpc:'2.0',id:req.id,result:input.history});
 }
 };
 process.exitCode=await runCli(input.args,io,undefined,undefined,undefined,undefined,fake);
`;
async function cliFixture() {
  const f = fixture();
  await workspace(cwd);
  await writeFile(join(cwd, preparedPath), f.input.artifact);
  await writeFile(join(cwd, signedPath), f.input.signed);
  const preview = [
    'submit-transaction',
    preparedPath,
    '--signed',
    signedPath,
    '--digest',
    f.input.digest,
    '--blueprint',
    'project.yaml',
    '--bindings',
    'public.json',
    '--json',
  ];
  const execute = [
    ...preview,
    '--expected-hash',
    f.p.hash,
    '--confirm-testnet-submission',
  ];
  const data = {
    pair: pair(f),
    lines: [...observedLine()],
    history: outcome(f),
  };
  const reconcile = ['reconcile-transaction', '--hash', f.p.hash, '--json'];
  return { f, preview, execute, reconcile, data };
}
it('runs the compiled CLI preview offline and preserves a reservation across a process exit in final inspection', async () => {
  const { f, preview, execute, reconcile, data } = await cliFixture();
  const r = child(preview, cliHarness, data);
  expect(r.status).toBe(0);
  expect(JSON.parse(r.out)).toMatchObject({
    state: 'preview-ready',
    mode: 'preview',
    requests: 0,
    hash: f.p.hash,
    code: 'ShopUSD',
  });
  expect(r.out + r.err).not.toContain(f.input.signed);
  expect(
    child([...preview, '--confirm-testnet-submission'], cliHarness, data)
      .status,
  ).toBe(1);
  expect(child(execute, cliHarness, { ...data, crash: 'before' }).status).toBe(
    81,
  );
  const restart = child(reconcile, cliHarness, data);
  expect(restart.status).toBe(3);
  expect(JSON.parse(restart.out)).toMatchObject({
    state: 'reserved',
    requests: 0,
  });
  expect(child(execute, cliHarness, data).status).toBe(2);
}, 60000);
it('recovers only by lookup after process exit inside the controlled exchange and later expiry', async () => {
  const { f, execute, reconcile, data } = await cliFixture();
  expect(child(execute, cliHarness, { ...data, crash: 'after' }).status).toBe(
    82,
  );
  expect((await setup(f).journal.latest(h))?.record.state).toBe(
    'submission-uncertain',
  );
  const r = child(
    reconcile,
    'Date.now=()=>' + (now + 300) * 1000 + ';' + cliHarness,
    data,
  );
  expect(r.status).toBe(0);
  expect(JSON.parse(r.out)).toMatchObject({
    state: 'confirmed-success',
    requests: 0,
    hash: f.p.hash,
    lineAuthorized: false,
  });
  expect(r.out + r.err).not.toContain(f.input.signed);
}, 45000);
it('passes exactly one verified ChangeTrust through the HTTPS boundary with a fake requester only', async () => {
  const f = fixture(),
    { services } = setup(f);
  const calls: string[] = [];
  const gateway = creationGateway((method, _url, _options, receive) => {
    const req = Object.assign(new EventEmitter(), {
      end(body: string) {
        const m = JSON.parse(body);
        if (
          method === 'sendTransaction' &&
          m.params.transaction !== f.input.signed
        )
          throw new Error();
        calls.push(method);
        const res = Object.assign(new EventEmitter(), {
          complete: true,
          statusCode: 200,
          destroy() {},
        });
        receive(res as unknown as IncomingMessage);
        const result =
          method === 'sendTransaction'
            ? {
                hash: f.p.hash,
                status: 'PENDING',
                latestLedger: 100,
                latestLedgerCloseTime: now - 1,
              }
            : outcome(f);
        res.emit(
          'data',
          Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })),
        );
        res.emit('end');
      },
    });
    queueMicrotask(() => {
      const socket = Object.assign(new EventEmitter(), { authorized: true });
      req.emit('socket', socket);
      socket.emit('secureConnect');
    });
    return req as unknown as ClientRequest;
  });
  expect(
    (
      await submitCreation(f.input, f.approval, {
        ...services,
        dispatch: gateway.dispatch,
        history: gateway.history,
      })
    ).state,
  ).toBe('confirmed-success');
  expect(calls).toEqual(['sendTransaction', 'getTransaction']);
});
it('validates the RPC envelope extension and blocks sponsored holders even when account counters are zero', async () => {
  const sponsored = xdr.LedgerEntryExt.v1(
    new xdr.LedgerEntryExtensionV1({
      sponsoringId: issuer.xdrPublicKey(),
      ext: xdr.LedgerEntryExtensionV1Ext.v0(),
    }),
  ).toXdr('base64');
  const empty = xdr.LedgerEntryExt.v0().toXdr('base64');
  const q = trustlineQuery(base.intent);
  for (const extXdr of [sponsored, '', empty + '=']) {
    reads([{ ...account(holder), extXdr }, account(issuer)]);
    await expect(trustEvidence(q)).rejects.toThrow();
  }
  reads([{ ...account(holder), extXdr: empty }, account(issuer)]);
  expect(await trustEvidence(q)).toEqual(fixture().e);
  const gateway = creationGateway(() => {
    throw new Error();
  });
  for (const [extXdr, expected] of [
    [sponsored, 'sponsored'],
    [empty, 'unsponsored'],
    [undefined, 'unavailable'],
    ['bad', 'unknown'],
  ] as const) {
    vi.stubGlobal('fetch', async (_: string, opts: RequestInit) => {
      const { id, method } = JSON.parse(String(opts.body));
      const result =
        method === 'getNetwork'
          ? { passphrase: Networks.TESTNET, protocolVersion: 30 }
          : { entries: [{ ...line(), extXdr }], latestLedger: 100 };
      return Response.json({ jsonrpc: '2.0', id, result });
    });
    const r = (await gateway.trustlines('testnet', [q])).get(q.id);
    expect(r?.state === 'present' ? r.sponsorship : r?.state).toBe(expected);
  }
});
it('rechecks freshness after a slow local journal read before reporting readiness or reserving', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f);
  services.journal = {
    ...journal,
    latest: async () => {
      vi.setSystemTime((now + 31) * 1000);
      return undefined;
    },
  };
  for (const approval of [undefined, f.approval]) {
    vi.setSystemTime(now * 1000);
    expect(await submitCreation(f.input, approval, services)).toMatchObject({
      state: 'safety-block',
      reason: 'source-freshness',
      requests: 0,
    });
  }
  expect(await journal.latest(h)).toBeUndefined();
  expect(calls).toEqual([]);
});
it('requires consistent issuer sequence metadata even though only the holder signs', async () => {
  for (const [seqLedger, seqTime] of [
    [99, now - 2],
    [100, now - 2],
    [99, now + 1],
  ] as const) {
    const ext = xdr.AccountEntryExt.v1(
      new xdr.AccountEntryExtensionV1({
        liabilities: new xdr.Liabilities({ buying: 0n, selling: 0n }),
        ext: xdr.AccountEntryExtensionV1Ext.v2(
          new xdr.AccountEntryExtensionV2({
            numSponsored: 0,
            numSponsoring: 0,
            signerSponsoringIDs: [],
            ext: xdr.AccountEntryExtensionV2Ext.v3(
              new xdr.AccountEntryExtensionV3({
                ext: xdr.ExtensionPoint.v0(),
                seqLedger,
                seqTime: BigInt(seqTime),
              }),
            ),
          }),
        ),
      }),
    );
    reads([account(holder), account(issuer, { ext })]);
    const promise = trustEvidence(trustlineQuery(base.intent));
    if (seqLedger === 99 && seqTime < now)
      expect(await promise).toEqual(fixture().e);
    else await expect(promise).rejects.toThrow();
  }
});
it('links a later v3 reservation to terminal CreateAccount history only at a higher signed sequence', async () => {
  const f = fixture(),
    old = legacy(),
    { journal } = setup(f);
  const first = await journal.append(undefined, old.record);
  const pending = await journal.append(
    first,
    transition(first.record, 'submission-uncertain'),
  );
  const terminal = await journal.append(
    pending,
    transition(pending.record, 'confirmed-failure', 101, undefined, now, now),
  );
  const evidence = {
    ...f.e,
    ledger: 101,
    closeTime: now,
    headerHash: header(101).id,
  };
  await expect(
    journal.append(
      terminal,
      reserveRecord(
        f.p,
        f.input.digest,
        f.input.signed,
        evidence,
        terminal.record,
      ),
    ),
  ).rejects.toThrow();
  const fresh = { ...evidence, sequence: old.record.sequence };
  const p = prepareChangeTrust(base.intent, fresh, now, adapter);
  const tx = TransactionBuilder.fromXdr(p.unsignedXdr, Networks.TESTNET);
  tx.sign(holder);
  const r = reserveRecord(
    p,
    artifactDigest(JSON.stringify(p) + '\n'),
    tx.toXdr(),
    fresh,
    terminal.record,
  );
  const next = await journal.append(terminal, r);
  expect((await journal.find(old.record.hash))?.record).toEqual(
    terminal.record,
  );
  expect((await journal.latest(h))?.record).toEqual(next.record);
  expect(next.record.version).toBe(3);
});
it('bounds NOT_FOUND polling and preserves the pending source without repeating the write', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f, 'NOT_FOUND');
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    state: 'pending-confirmation',
    exit: 3,
    requests: 1,
    limitUnits: base.intent.limitUnits,
  });
  expect((await journal.latest(h))?.record.state).toBe('pending-confirmation');
  expect((await submitCreation(f.input, undefined, services)).state).toBe(
    'source-reserved',
  );
  expect(calls).toEqual([
    'sendTransaction',
    'getTransaction',
    'getTransaction',
    'getTransaction',
  ]);
});

it('rejects evidence older than verified absence and separates contradictory follow-up flags from attribution', async () => {
  const f = fixture(),
    { services, journal } = setup(f, 'loss');
  await submitCreation(f.input, f.approval, services);
  const restart = setup(f);
  const stale = observedLine(1);
  for (const l of stale.values()) l.lastModifiedLedgerSeq = f.e.ledger;
  restart.services.trustlines = async () => stale;
  expect(await reconcileCreation(f.p.hash, restart.services)).toMatchObject({
    state: 'possible-reset',
    exit: 3,
    requests: 0,
  });
  expect((await journal.latest(h))?.record.state).toBe('submission-uncertain');
  let n = 0;
  restart.services.trustlines = async () => observedLine(n++);
  const r = await reconcileCreation(f.p.hash, restart.services);
  expect(r).toMatchObject({
    state: 'confirmed-success',
    lineState: 'unknown',
    exit: 0,
  });
  expect(r.lineAuthorized).toBeUndefined();
  restart.services.trustlines = async () => stale;
  expect(await reconcileCreation(f.p.hash, restart.services)).toMatchObject({
    state: 'confirmed-success',
    lineState: 'unknown',
  });
  expect(restart.calls).toEqual(['getTransaction']);
});
