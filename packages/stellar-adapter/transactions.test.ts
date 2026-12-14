import {
  Account,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  readFile,
  writeFile,
  mkdtemp,
  rm,
  link,
  unlink,
  symlink,
  mkdir,
  rename,
  readdir,
} from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  artifactDigest,
  createPlan,
  parseBlueprint,
  prepareTransaction,
  transactionIntent,
  verifyTransaction,
} from '../core/src/index.js';
import { runLifecycle } from '../../apps/cli/src/lifecycle.js';
import { runCli } from '../../apps/cli/src/cli.js';
import {
  transactionAdapter as adapter,
  type RpcExchange,
} from './src/index.js';

const now = 1800000000;
const key = (n: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n));
const master = key(1),
  admin = master.publicKey(),
  developer = key(2).publicKey();
const plan = createPlan(
  parseBlueprint(
    'version: 1\nproject: stellar-revive-demo\nnetwork: testnet\naccounts: [{name: admin}, {name: developer}]',
  ),
);
const bindings = JSON.stringify({
  version: 1,
  project: plan.project,
  network: 'testnet',
  accounts: { admin, developer },
});
const options = {
  source: 'admin',
  destination: 'developer',
  startingBalance: '1.2500001',
  maxFeeStroops: '200',
  validForSeconds: 120,
};
const intent = transactionIntent(plan, bindings, options, adapter.valid);
const evidence = {
  state: 'present',
  address: admin,
  ledger: 100,
  closeTime: now - 1,
  sequence: '9007199254740993',
  balanceStroops: '100000000000',
  baseReserveStroops: '5000000',
  baseFeeStroops: '100',
  masterWeight: 1,
  low: 1,
  medium: 1,
  subentries: 0,
  extraSigners: 0,
  liabilities: '0',
  sponsorship: false,
};
const prepared = prepareTransaction(intent, evidence, now, adapter);
const artifact = JSON.stringify(prepared) + '\n',
  digest = artifactDigest(artifact);
function sign(network: string = Networks.TESTNET, ...keys: Keypair[]) {
  const tx = TransactionBuilder.fromXdr(prepared.unsignedXdr, network);
  tx.sign(...keys);
  return tx.toXdr();
}
const signed = sign(Networks.TESTNET, master);
const verify = (value: string) =>
  verifyTransaction(artifact, digest, value, now, adapter);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('resolves the plan and signs an exact deterministic Testnet body above MAX_SAFE_INTEGER', () => {
  expect(verify(signed)).toEqual(prepared);
  const env = xdr.TransactionEnvelope.fromXdr(prepared.unsignedXdr, 'base64');
  if (env.type !== 'envelopeTypeTx') throw new Error();
  const { tx } = env.v1;
  expect(tx.seqNum).toBe(9007199254740994n);
  expect(tx.fee).toBe(200);
  const op = tx.operations[0]!.body;
  if (op.type !== 'createAccount' || tx.cond.type !== 'precondTime')
    throw new Error();
  expect(op.createAccountOp.startingBalance).toBe(12500001n);
  expect(tx.cond.timeBounds.maxTime).toBe(BigInt(now + 120));
});
it('requires distinct declared and bound identities and a matching project', () => {
  for (const bad of [
    bindings.replace(admin, developer),
    bindings.replace(developer, 'invalid'),
    bindings.replace('developer', 'unknown'),
    bindings.replace(plan.project, 'other'),
    bindings.replace('"admin"', '"admin":"bad","admin"'),
  ])
    expect(() =>
      transactionIntent(plan, bad, options, adapter.valid),
    ).toThrow();
  for (const source of ['missing', 'developer'])
    expect(() =>
      transactionIntent(plan, bindings, { ...options, source }, adapter.valid),
    ).toThrow();
});
it('rejects lossy and noncanonical XLM input', () => {
  for (const startingBalance of [
    '0.99',
    '1.00000001',
    '1e1',
    '100.0000001',
    '01',
    '-1',
  ])
    expect(() =>
      transactionIntent(
        plan,
        bindings,
        { ...options, startingBalance },
        adapter.valid,
      ),
    ).toThrow();
});
it('enforces the closed intent and fee and duration limits', () => {
  for (const changes of [
    { network: 'mainnet' },
    { network: 'local' },
    { version: 2 },
    { operation: 'Payment' },
    { operations: [] },
    { secret: 'redacted' },
    { destinationAddress: admin },
    { sourceAddress: 'G'.repeat(56) },
    { maxFeeStroops: '99' },
    { maxFeeStroops: '10001' },
    { maxFeeStroops: '1.1' },
    { validForSeconds: 29 },
    { validForSeconds: 301 },
    { validForSeconds: 30.5 },
  ]) {
    expect(() =>
      prepareTransaction(
        Object.assign({}, intent, changes),
        evidence,
        now,
        adapter,
      ),
    ).toThrow();
  }
});
it('runs compiled CLI preparation with injected evidence and offline verification in an isolated directory', async () => {
  const cwd = await mkdtemp(resolve('sr004a-test-'));
  const path = '.stellar-transactions/demo.prepared.json',
    signature = '.stellar-transactions/demo.signed.xdr';
  const moduleURL = (path: string) =>
    JSON.stringify(pathToFileURL(resolve(path)).href);
  const harness = `
 import {runCli} from ${moduleURL('apps/cli/dist/cli.js')};
 globalThis.fetch=()=>{throw Error('Network disabled')};
 const source=async()=>{
 if(process.argv.includes('.stellar-transactions/race.prepared.json')){
 const {writeFile}=await import('node:fs/promises');
 await writeFile('.stellar-transactions/race.prepared.json','existing',{flag:'wx'});
 }
 return {... ${JSON.stringify(evidence)},closeTime:Math.floor(Date.now()/1000)};
 };
 process.exitCode=await runCli(process.argv.slice(1),{out:s=>process.stdout.write(s),err:s=>process.stderr.write(s)},undefined,undefined,undefined,source);
 `;
  const run = (...args: string[]) =>
    spawnSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
    });
  const prep = [
    '--input-type=module',
    '-e',
    harness,
    'prepare-transaction',
    resolve('examples/minimal/revive.yaml'),
    '--bindings',
    'bindings.json',
    '--source',
    'admin',
    '--destination',
    'developer',
    '--starting-balance',
    options.startingBalance,
    '--max-fee-stroops',
    '200',
    '--valid-for-seconds',
    '120',
    '--out',
    path,
    '--json',
  ];
  try {
    await writeFile(join(cwd, 'bindings.json'), bindings);
    const first = run(...prep);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    const report = JSON.parse(first.stdout);
    expect(report).toMatchObject({
      state: 'prepared',
      submitted: false,
      nextSequence: '9007199254740994',
    });
    const text = await readFile(join(cwd, path), 'utf8');
    expect(artifactDigest(text)).toBe(report.digest);
    const unsafe = prep.map((arg) =>
      arg === path ? '.stellar-transactions/../escape.prepared.json' : arg,
    );
    expect(run(...unsafe).status).toBe(1);
    for (const invalid of [
      resolve(cwd, '.stellar-transactions/abs.prepared.json'),
      '.stellar-transactions/nul.prepared.json',
      '.stellar-transactions/bad:ads.prepared.json',
      '.stellar-transactions/back\\slash.prepared.json',
    ]) {
      expect(run(...prep.map((a) => (a === path ? invalid : a))).status).toBe(
        1,
      );
    }
    const raced = '.stellar-transactions/race.prepared.json';
    const race = prep.map((a) => (a === path ? raced : a));
    expect(run(...race).status).toBe(1);
    expect(await readFile(join(cwd, raced), 'utf8')).toBe('existing');
    expect(
      (await readdir(join(cwd, '.stellar-transactions'))).some((name) =>
        name.startsWith('tmp-'),
      ),
    ).toBe(false);
    expect(run(...prep).status).toBe(1);
    expect((await readFile(join(cwd, path), 'utf8')) === text).toBe(true);
    const tx = TransactionBuilder.fromXdr(
      JSON.parse(text).unsignedXdr,
      Networks.TESTNET,
    );
    tx.sign(master);
    await writeFile(join(cwd, signature), tx.toXdr() + '\r\n');
    const args = [
      resolve('apps/cli/dist/index.js'),
      'verify-transaction',
      path,
      '--signed',
      signature,
      '--digest',
      report.digest,
      '--json',
    ];
    const verified = run(...args);
    expect((verified.stdout + verified.stderr).includes(tx.toXdr())).toBe(
      false,
    );
    expect(verified.status).toBe(0);
    expect(JSON.parse(verified.stdout)).toMatchObject({
      ...report,
      state: 'signed-verified',
    });
    const alias = join(cwd, 'alias.signed.xdr');
    await link(join(cwd, signature), alias);
    expect(run(...args).status).toBe(1);
    await unlink(alias);
    await writeFile(
      join(cwd, signature),
      Buffer.concat([Buffer.from(tx.toXdr()), Buffer.of(0xff)]),
    );
    expect(run(...args).status).toBe(1);
    await writeFile(join(cwd, signature), 'sensitive-placeholder'.repeat(300));
    const rejected = run(...args);
    expect(rejected.status).toBe(1);
    expect(rejected.stdout).toBe('');
    expect(rejected.stderr.includes('sensitive-placeholder')).toBe(false);
    const dir = join(cwd, '.stellar-transactions');
    const target = join(cwd, 'isolated');
    await mkdir(target);
    await rename(dir, join(cwd, 'original'));
    await symlink(
      target,
      dir,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(run(...prep).status).toBe(1);
    expect(await readdir(target)).toEqual([]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 60000);
it('blocks mismatched bindings, duplicate options and unsupported flags before fetching', async () => {
  const calls = controlledSource();
  const args = [
    'prepare-transaction',
    'examples/minimal/revive.yaml',
    '--bindings',
    'examples/payment-demo/bindings.json',
    '--source',
    'admin',
    '--destination',
    'developer',
    '--starting-balance',
    '1',
    '--max-fee-stroops',
    '100',
    '--valid-for-seconds',
    '60',
    '--out',
    '.stellar-transactions/../demo.prepared.json',
  ];
  for (const extra of [
    [],
    ['--source', 'second'],
    ['--secret=sensitive-placeholder'],
  ]) {
    let output = '',
      error = '';
    expect(
      await runCli([...args, ...extra], {
        out: (s) => (output += s),
        err: (s) => (error += s),
      }),
    ).toBe(1);
    expect(output).toBe('');
    expect(error.includes('sensitive-placeholder')).toBe(false);
  }
  expect(calls).toEqual([]);
});
it('blocks stale, absent, future, mismatched and overflowing evidence', () => {
  for (const patch of [
    { state: 'unknown' },
    { state: 'absent' },
    { closeTime: now - 31 },
    { closeTime: now + 1 },
    { address: developer },
    { sequence: '9223372036854775807' },
    { sequence: 123 },
  ])
    expect(() =>
      prepareTransaction(intent, { ...evidence, ...patch }, now, adapter),
    ).toThrow();
});
it('checks signer, encumbrances, fee floor and reserves for both accounts', () => {
  for (const patch of [
    { masterWeight: 0 },
    { low: 2 },
    { medium: 2 },
    { extraSigners: 1 },
    { liabilities: '1' },
    { sponsorship: true },
    { subentries: 1 },
    { baseFeeStroops: '201' },
    { baseReserveStroops: '7000000' },
    { balanceStroops: undefined },
    { balanceStroops: '22500200' },
  ])
    expect(() =>
      prepareTransaction(intent, { ...evidence, ...patch }, now, adapter),
    ).toThrow();
  expect(
    prepareTransaction(
      intent,
      { ...evidence, balanceStroops: '22500201' },
      now,
      adapter,
    ).hash,
  ).toBe(prepared.hash);
});
it('checks a single real signature even with a matching hint', () => {
  const bad = Buffer.from(signed, 'base64');
  bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
  for (const input of [
    prepared.unsignedXdr,
    sign(Networks.TESTNET, key(3)),
    sign('other network', master),
    sign(Networks.TESTNET, master, master),
    bad.toString('base64'),
    '???',
    signed + ' ',
    'A'.repeat(4097),
  ])
    expect(() => verify(input)).toThrow(/rejected/);
});
it('checks time, trusted file digest, duplicate fields and reconstructed body independently', () => {
  for (const time of [now - 1, now + 120])
    expect(() =>
      verifyTransaction(artifact, digest, signed, time, adapter),
    ).toThrow();
  expect(() =>
    verifyTransaction(
      artifact.replace(plan.project, 'other'),
      digest,
      signed,
      now,
      adapter,
    ),
  ).toThrow();
  for (const text of [
    artifact.replace('{', '{"version":1,'),
    artifact.replace('12500001', '12500002'),
    artifact.replace(prepared.hash, 'a'.repeat(64)),
    artifact.replace(prepared.unsignedXdr, signed),
    artifact.replace('{', '{"extra":1,'),
  ])
    expect(() =>
      verifyTransaction(text, artifactDigest(text), signed, now, adapter),
    ).toThrow();
});
it.each([
  'source',
  'destination',
  'amount',
  'sequence',
  'fee',
  'time',
  'memo',
  'preconditions',
  'operation source',
  'operation type',
  'extra operation',
  'fee bump',
])('rejects a freshly signed change to %s', (change) => {
  const builder = new TransactionBuilder(
    new Account(
      change === 'source' ? key(3).publicKey() : admin,
      change === 'sequence' ? '1' : evidence.sequence,
    ),
    {
      networkPassphrase: Networks.TESTNET,
      fee: change === 'fee' ? '201' : '200',
      timebounds: {
        minTime: now,
        maxTime: now + (change === 'time' ? 121 : 120),
      },
    },
  );
  const op = Operation.createAccount({
    destination: change === 'destination' ? key(3).publicKey() : developer,
    startingBalance: change === 'amount' ? '2' : options.startingBalance,
    ...(change === 'operation source' ? { source: admin } : {}),
  });
  builder.addOperation(
    change === 'operation type'
      ? Operation.manageData({ name: 'test', value: 'x' })
      : op,
  );
  if (change === 'memo') builder.addMemo(Memo.text('changed'));
  if (change === 'extra operation') builder.addOperation(op);
  if (change === 'preconditions') builder.setLedgerbounds(1, 500);
  const tx = builder.build();
  tx.sign(master);
  const changed =
    change === 'fee bump'
      ? TransactionBuilder.buildFeeBumpTransaction(
          admin,
          '500',
          tx,
          Networks.TESTNET,
        )
      : tx;
  expect(() => verify(changed.toXdr())).toThrow(/rejected/);
});
function controlledSource(change = '') {
  const calls: string[] = [];
  const zero = new Uint8Array(32);
  const header = new xdr.LedgerHeader({
    ledgerVersion: 30,
    previousLedgerHash: zero,
    scpValue: new xdr.StellarValue({
      txSetHash: zero,
      closeTime: BigInt(now - 1),
      upgrades: [],
      ext: xdr.StellarValueExt.stellarValueBasic(),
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
    ext: xdr.LedgerHeaderExt.v0(),
  });
  const hash = createHash('sha256').update(header.toXdr()).digest();
  const account = new xdr.AccountEntry({
    accountId: master.xdrPublicKey(),
    balance: 100000000000n,
    seqNum: 9007199254740993n,
    numSubEntries: change === 'subentry' ? 1 : 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 1, 1, 1),
    signers: [],
    ext: change.startsWith('ext-')
      ? xdr.AccountEntryExt.v1(
          new xdr.AccountEntryExtensionV1({
            liabilities: new xdr.Liabilities({
              buying: 0n,
              selling: change === 'ext-liability' ? 1n : 0n,
            }),
            ext: xdr.AccountEntryExtensionV1Ext.v2(
              new xdr.AccountEntryExtensionV2({
                numSponsored: change === 'ext-sponsored' ? 1 : 0,
                numSponsoring: 0,
                signerSponsoringIDs: [],
                ext: xdr.AccountEntryExtensionV2Ext.v3(
                  new xdr.AccountEntryExtensionV3({
                    ext: xdr.ExtensionPoint.v0(),
                    seqLedger: change === 'ext-contradiction' ? 100 : 99,
                    seqTime: BigInt(now - 2),
                  }),
                ),
              }),
            ),
          }),
        )
      : xdr.AccountEntryExt.v0(),
  });
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const { method, id, params } = JSON.parse(String(init.body));
    calls.push(method);
    const result =
      method === 'getNetwork'
        ? {
            passphrase: change === 'network' ? 'wrong' : Networks.TESTNET,
            protocolVersion: 30,
          }
        : method === 'getLedgerEntries'
          ? {
              latestLedger: 100,
              entries:
                change === 'absent'
                  ? []
                  : [
                      {
                        key: params.keys[0],
                        lastModifiedLedgerSeq: 99,
                        xdr: xdr.LedgerEntryData.account(account).toXdr(
                          'base64',
                        ),
                      },
                    ],
            }
          : {
              id: change === 'hash' ? 'wrong' : hash.toString('hex'),
              sequence: change === 'ledger' ? 101 : 100,
              closeTime: String(now - 1),
              protocolVersion: 30,
              headerXdr:
                change === 'wrapped'
                  ? new xdr.LedgerHeaderHistoryEntry({
                      hash,
                      header,
                      ext: xdr.LedgerHeaderHistoryEntryExt.v0(),
                    }).toXdr('base64')
                  : header.toXdr('base64'),
            };
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  return calls;
}
it('checks actual account extensions against liabilities, sponsorship and modification ledger', async () => {
  controlledSource('ext-valid');
  expect(await adapter.source(admin)).toEqual(evidence);
  for (const change of [
    'ext-liability',
    'ext-sponsored',
    'ext-contradiction',
  ]) {
    controlledSource(change);
    await expect(adapter.source(admin)).rejects.toThrow();
  }
});
it('matches header hash, ledger and exact account fields before constructing', async () => {
  for (const format of ['', 'wrapped']) {
    const calls = controlledSource(format);
    expect(await adapter.source(admin)).toEqual(evidence);
    expect(calls).toEqual([
      'getNetwork',
      'getLedgerEntries',
      'getLatestLedger',
    ]);
  }
});
it('fails closed on identity, absence, account complexity and header contradictions', async () => {
  for (const change of ['network', 'absent', 'subentry', 'ledger', 'hash']) {
    const calls = controlledSource(change);
    await expect(adapter.source(admin)).rejects.toThrow();
    if (change === 'network') expect(calls).toEqual(['getNetwork']);
  }
});

const { hash } = prepared;
const authorization = { network: 'testnet', hash, submit: true } as const;
const input = { artifact, digest, signed };
function resultXdr(success: boolean) {
  const result = success
    ? xdr.CreateAccountResult.createAccountSuccess()
    : xdr.CreateAccountResult.createAccountUnderfunded();
  const ops = [
    xdr.OperationResult.opInner(xdr.OperationResultTr.createAccount(result)),
  ];
  return new xdr.TransactionResult({
    feeCharged: 100n,
    result: success
      ? xdr.TransactionResultResult.txSuccess(ops)
      : xdr.TransactionResultResult.txFailed(ops),
    ext: xdr.TransactionResultExt.v0(),
  }).toXdr('base64');
}
function exchange(...responses: string[]) {
  const calls: string[] = [];
  const rpc: RpcExchange = async (req, signal) => {
    calls.push(req.method);
    const status = responses.shift();
    if (status === 'timeout') return new Promise(() => {});
    if (signal.aborted || status === 'malformed') return '{';
    const common = {
      latestLedger: 103,
      latestLedgerCloseTime: String(now + 10),
    };
    const result =
      req.method === 'sendTransaction'
        ? {
            ...common,
            hash: status === 'wrong' ? '0'.repeat(64) : hash,
            status: status === 'wrong' ? 'PENDING' : status,
          }
        : {
            ...common,
            oldestLedger: 1,
            oldestLedgerCloseTime: '1',
            txHash: status === 'mismatch' ? '0'.repeat(64) : hash,
            status: [
              'mismatch',
              'contradiction',
              'stale',
              'early',
              'feeBumpHash',
              'timeMismatch',
            ].includes(status ?? '')
              ? 'SUCCESS'
              : status,
            ...(status === 'NOT_FOUND'
              ? {
                  ledger: 0,
                  createdAt: '0',
                  applicationOrder: 0,
                  feeBump: false,
                  events: {},
                }
              : {
                  ...(status === 'feeBumpHash'
                    ? { feeBumpTxHash: 'a'.repeat(64) }
                    : {}),
                  ledger: status === 'stale' ? 100 : 101,
                  createdAt: String(
                    status === 'early'
                      ? now - 1
                      : status === 'timeMismatch'
                        ? now + 10
                        : now + 2,
                  ),
                  applicationOrder: 1,
                  feeBump: false,
                  envelopeXdr: signed,
                  resultXdr: resultXdr(
                    status !== 'FAILED' && status !== 'contradiction',
                  ),
                }),
          };
    return JSON.stringify({ jsonrpc: '2.0', id: req.id, result });
  };
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  return { transport: rpc, calls };
}
it('requires separate exact authorization after signature verification', async () => {
  const { transport, calls } = exchange();
  for (const auth of [undefined, { ...authorization, hash: 'bad' }])
    expect((await runLifecycle(input, transport, auth)).state).toBe(
      'ready-for-authorization',
    );
  await expect(
    runLifecycle({ ...input, signed: 'bad' }, transport, authorization),
  ).rejects.toThrow();
  expect(calls).toEqual([]);
});
it('distinguishes acknowledgement and a later matched ledger result', async () => {
  const { transport, calls } = exchange('PENDING', 'NOT_FOUND', 'SUCCESS');
  const pending = runLifecycle(input, transport, authorization);
  await vi.advanceTimersByTimeAsync(500);
  expect((await pending).history).toEqual([
    'prepared',
    'signed-verified',
    'ready-for-authorization',
    'submission-attempted',
    'pending',
    'confirmed-success',
  ]);
  expect(calls).toEqual([
    'sendTransaction',
    'getTransaction',
    'getTransaction',
  ]);
});
it('reconciles duplicate by hash without resending and recognizes failed operation XDR', async () => {
  const { transport, calls } = exchange('DUPLICATE', 'FAILED');
  expect((await runLifecycle(input, transport, authorization)).state).toBe(
    'confirmed-failure',
  );
  expect(calls).toEqual(['sendTransaction', 'getTransaction']);
});
it('bounds NOT_FOUND polling without inferring nonexecution', async () => {
  const { transport, calls } = exchange(
    'PENDING',
    'NOT_FOUND',
    'NOT_FOUND',
    'NOT_FOUND',
    'SUCCESS',
  );
  const pending = runLifecycle(input, transport, authorization);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toMatchObject({ state: 'outcome-unknown', lookups: 3 });
  expect(calls.length).toBe(4);
});
it('preserves ambiguity for invalid replies, errors and both transport deadlines', async () => {
  for (const responses of [
    ['timeout'],
    ['wrong'],
    ['malformed'],
    ['ERROR'],
    ['TRY_AGAIN_LATER'],
    ['PENDING', 'timeout'],
    ['PENDING', 'mismatch'],
    ['PENDING', 'contradiction'],
    ['PENDING', 'stale'],
    ['PENDING', 'early'],
    ['PENDING', 'feeBumpHash'],
    ['PENDING', 'timeMismatch'],
    ['PENDING', 'malformed'],
  ]) {
    const { transport, calls } = exchange(...responses);
    const pending = runLifecycle(input, transport, authorization);
    await vi.advanceTimersByTimeAsync(2100);
    expect((await pending).state).toBe('outcome-unknown');
    expect(calls.filter((m) => m === 'sendTransaction')).toHaveLength(1);
  }
});
it('requires own enumerable data fields and literal signed bytes', () => {
  for (const invalid of [
    Object.create(intent),
    Object.defineProperty({ ...intent }, 'secret', { value: 'x' }),
    {
      ...intent,
      get network() {
        return 'testnet' as const;
      },
    },
  ]) {
    expect(() => prepareTransaction(invalid, evidence, now, adapter)).toThrow();
  }
  expect(() =>
    prepareTransaction(intent, Object.create(evidence), now, adapter),
  ).toThrow();
  expect(() =>
    transactionIntent(plan, bindings, Object.create(options), adapter.valid),
  ).toThrow();
  expect(() =>
    verifyTransaction(
      artifact,
      digest,
      Buffer.from(signed) as unknown as string,
      now,
      adapter,
    ),
  ).toThrow();
});
it('rejects escaped duplicate keys and ambiguous numeric representations even with matching file hashes', () => {
  for (const text of [
    artifact.replace('{', '{"vers\\u0069on":1,'),
    artifact.replace('"ledger":100', '"ledger":100.000000000000001'),
    artifact.replace('"version":1', '"version":1e0'),
    '\uFEFF' + artifact,
  ]) {
    expect(() =>
      verifyTransaction(text, artifactDigest(text), signed, now, adapter),
    ).toThrow();
  }
});
it('rejects a valid signature with a false hint and an extra distinct signature', () => {
  const altered = Buffer.from(signed, 'base64');
  // DecoratedSignature ends in a four-byte hint, length and 64 signature bytes.
  altered[altered.length - 72] = altered[altered.length - 72]! ^ 1;
  expect(() => verify(altered.toString('base64'))).toThrow();
  expect(() => verify(sign(Networks.TESTNET, master, key(3)))).toThrow();
});
it('refuses inherited or wrong-network authorization and fabricated verification claims', async () => {
  const { transport, calls } = exchange('PENDING', 'SUCCESS');
  for (const auth of [
    Object.create(authorization),
    { ...authorization, network: 'mainnet' },
    { ...authorization, submit: 'true' },
    {
      ...authorization,
      get submit() {
        return true;
      },
    },
  ]) {
    expect((await runLifecycle(input, transport, auth)).state).toBe(
      'ready-for-authorization',
    );
  }
  const claimed = { ...input, state: 'signed-verified', verify: () => true };
  await expect(
    runLifecycle(claimed, transport, authorization),
  ).rejects.toThrow();
  await expect(
    runLifecycle(
      { ...input, signed: sign('other', master) },
      transport,
      authorization,
    ),
  ).rejects.toThrow();
  await expect(
    runLifecycle(
      input,
      { verify: () => true } as unknown as RpcExchange,
      authorization,
    ),
  ).rejects.toThrow();
  expect(calls).toEqual([]);
});
it('checks expiration again at dispatch and never sends expired bytes', async () => {
  const { transport, calls } = exchange('PENDING');
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValueOnce(now * 1000)
    .mockReturnValue((now + 120) * 1000);
  try {
    await expect(runLifecycle(input, transport, authorization)).rejects.toThrow(
      /validity/,
    );
    await expect(runLifecycle(input, transport, authorization)).rejects.toThrow(
      /rejected/,
    );
    expect(calls).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});
it('does not treat malformed or duplicate wire fields as ledger evidence', async () => {
  for (const bad of [
    '{"id":2,"id":2}',
    'x'.repeat(524289),
    JSON.stringify({
      id: 2,
      jsonrpc: '2.0',
      result: { status: 'SUCCESS', txHash: hash },
    }),
  ]) {
    const { transport: send } = exchange('PENDING');
    const raw: RpcExchange = async (req, signal) =>
      req.method === 'sendTransaction' ? send(req, signal) : bad;
    expect((await runLifecycle(input, raw, authorization)).state).toBe(
      'outcome-unknown',
    );
  }
});
