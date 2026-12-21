import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import {
  mkdtemp,
  realpath,
  rm,
  writeFile,
  readFile,
  rename,
} from 'node:fs/promises';
import { prepareTransaction, reserveRecord } from '../core/src/index.js';
import { transactionAdapter } from './src/index.js';
import {
  Address,
  nativeToScVal,
  Keypair,
  Networks,
  TransactionBuilder,
  xdr as x,
} from '@stellar/stellar-sdk';
import * as policy from '../deployment-policy.mjs';
import { transactionJournal } from '../../apps/cli/src/journal.js';
import { runCli } from '../../apps/cli/src/cli.js';
import {
  artifactDigest,
  deploymentRecord,
  deploymentText,
  submitDeployment,
  reconcileDeployment,
  type Journal,
  type TransactionAttempt,
} from '../core/src/index.js';
import { coordinateDeployment } from '../core/src/deployment-execution.js';
import {
  scenario,
  fixture,
  source,
  methods,
  encode,
  mockRpc,
  intent,
  moduleBytes,
  sha,
} from './deployment-fixtures.js';
import {
  assembleDeployment,
  verifyDeployment,
  recheckDeployment,
  deploymentEffects,
} from './src/deployment.js';
import { deploymentTransport } from './src/lifecycle.js';
import { request } from 'node:https';
vi.mock('node:https', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:https')>()),
  request: vi.fn(),
}));
import {
  deploymentHistory,
  dispatchDeployment,
} from './src/deployment-execution.js';
import { deploymentSocket } from './src/deployment-socket.js';
import { TESTNET_RPC_URL } from './src/network.js';
vi.mock('./src/deployment-socket.js', () => ({ deploymentSocket: vi.fn() }));
vi.mock('@stellar-revive/core', () => import('../core/src/index.js'));
vi.mock('@stellar-revive/stellar-adapter', () => import('./src/index.js'));
let dir: string;
const journal = () => transactionJournal(join(dir, '.revive'));
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sr006c-')));
  vi.spyOn(Date, 'now').mockReturnValue(1000000);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error();
    }),
  );
  const original = policy.checkPaymentIntent;
  vi.spyOn(policy, 'checkPaymentIntent').mockImplementation((i) =>
    original(
      i.wasmHash === intent.wasmHash
        ? { ...i, wasmHash: policy.paymentDigest }
        : i,
    ),
  );
  methods.length = 0;
  vi.mocked(deploymentSocket).mockReset();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
  expect(methods).not.toContain('sendTransaction');
});
function setup(
  operation: 'upload' | 'create' = 'upload',
  bytes = moduleBytes,
  balanceStroops?: string,
  anchor?: typeof stamp,
) {
  const { input, response } = scenario(operation, bytes);
  const p = deploymentRecord.parse({
    version: 'sr006-prepared-2',
    ...input,
    observation: { ...input.observation, ...(anchor ? { anchor } : {}) },
    source: {
      ...input.source,
      balanceStroops: balanceStroops ?? input.source.balanceStroops,
    },
    ...assembleDeployment(input, bytes, response),
  });
  const text = deploymentText(p);
  const tx = TransactionBuilder.fromXdr(p.unsignedXdr, Networks.TESTNET);
  tx.sign(fixture);
  const signed = tx.toXdr();
  const selection = {
    network: 'testnet',
    operation,
    hash: p.hash,
    digest: artifactDigest(text),
  } as const;
  const approval = { ...selection, confirm: true } as const;
  const services = {
    journal: journal(),
    verifyDeployment,
    load: vi.fn(async () => ({ intent: p.intent, text, signed, bytes })),
    recheckDeployment: vi.fn(async () => ({
      source: p.source,
      anchor: stamp,
      observation: p.observation,
    })),
  };
  const send = vi.fn(async () => 'PENDING');
  const run = () => coordinateDeployment(selection, approval, services, send);
  return { p, selection, approval, services, send, signed, run, bytes };
}
const stamp = {
  headerHash: '11'.repeat(32),
  previousHash: '22'.repeat(32),
  accountHash: '33'.repeat(32),
};
type Test = ReturnType<typeof setup>;
it('R1 A rejects contradictory same-height balances after advancement', async () => {
  const t = setup('upload', moduleBytes, '1000000000');
  vi.mocked(Date.now).mockReturnValue(1002000);
  const sample = (balanceStroops: string) => ({
    anchor: stamp,
    source: { ...t.p.source, ledger: 101, closeTime: 1001, balanceStroops },
    observation: { ...t.p.observation, ledger: 101 },
  });
  t.services.recheckDeployment
    .mockResolvedValueOnce(sample('1000000000'))
    .mockResolvedValueOnce(sample('900000000'));
  const r = await t.run();
  expect(t.send).toHaveBeenCalledTimes(0);
  expect(r.state).toBe('blocked');
});
function withChanges(
  t: Test,
  status: string,
  field: 'txChangesBefore' | 'txChangesAfter',
  changes: x.LedgerEntryChange[],
  replace = false,
) {
  const h = history(t, status);
  if (!('resultMetaXdr' in h)) throw Error();
  const meta = x.TransactionMeta.fromXdr(h.resultMetaXdr, 'base64');
  if (meta.type !== 'v4') throw Error();
  if (replace) meta.v4[field].length = 0;
  meta.v4[field].push(...changes);
  return { ...h, resultMetaXdr: encode(meta) };
}
it.each(['SUCCESS', 'FAILED'])(
  'R1 B rejects contradictory transaction changes on %s',
  async (status) => {
    const t = setup();
    await t.run();
    const conflict = withChanges(
      t,
      status,
      'txChangesAfter',
      metadata(t, true),
    );
    const r = await recover(t, conflict).run();
    expect(r.state).toBe('unverified-history');
    expect((await journal().latest(source))?.record.state).toBe(
      'pending-confirmation',
    );
  },
);
it.each(['error', 'close', 'abort'])(
  'R1 C prevents a late body after transport %s during claim verification',
  async (mode) => {
    const controller = new AbortController();
    const end = vi.fn();
    const { boundedExchange } = await import('./src/creation.js');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const exchange = boundedExchange(
      () => {
        const req = Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end,
        });
        const socket = Object.assign(new EventEmitter(), { authorized: true });
        queueMicrotask(() => {
          req.emit('socket', socket);
          socket.emit('secureConnect');
          if (mode === 'abort') controller.abort();
          else req.emit(mode, Error());
        });
        return req as never;
      },
      () => ({ min: 990, max: 1030, close: 999 }),
      true,
      () => gate,
    );
    await expect(
      exchange(
        {
          id: 1,
          jsonrpc: '2.0',
          method: 'sendTransaction',
          params: { transaction: 'fixture' },
        },
        controller.signal,
      ),
    ).rejects.toThrow();
    release();
    await new Promise((resolve) => setImmediate(resolve));
    expect(end).not.toHaveBeenCalled();
  },
);
it.each([
  'same',
  'next',
  'gap',
  'header',
  'parent',
  'account',
  'link',
  'clock',
  'rollback',
  'missing',
])('R1 A verifies successive inspections %s', async (mode) => {
  const t = setup();
  vi.mocked(Date.now).mockReturnValue(1005000);
  const snapshot = (
    ledger: number,
    closeTime: number,
    anchor: typeof stamp,
  ) => ({
    source: { ...t.p.source, ledger, closeTime },
    observation: { ...t.p.observation, ledger },
    anchor,
  });
  const first = snapshot(101, 1001, stamp);
  const next = {
    ...stamp,
    headerHash: '44'.repeat(32),
    previousHash: stamp.headerHash,
  };
  const last =
    mode === 'next'
      ? snapshot(102, 1002, next)
      : mode === 'gap'
        ? snapshot(104, 1004, { ...next, previousHash: '55'.repeat(32) })
        : mode === 'link'
          ? snapshot(102, 1002, { ...next, previousHash: stamp.previousHash })
          : mode === 'clock'
            ? snapshot(102, 1000, next)
            : mode === 'rollback'
              ? snapshot(100, 999, stamp)
              : snapshot(101, 1001, {
                  ...stamp,
                  ...(mode === 'header'
                    ? { headerHash: next.headerHash }
                    : mode === 'parent'
                      ? { previousHash: '00'.repeat(32) }
                      : mode === 'account'
                        ? { accountHash: '55'.repeat(32) }
                        : mode === 'missing'
                          ? { headerHash: '' }
                          : {}),
                });
  t.services.recheckDeployment
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(last);
  const ok = ['same', 'next', 'gap'].includes(mode);
  expect((await t.run()).state).toBe(ok ? 'pending-confirmation' : 'blocked');
  expect(t.send).toHaveBeenCalledTimes(ok ? 1 : 0);
});
it.each(['same', 'wrong', 'adjacent', 'unlinked'])(
  'R1 A checks the preparation anchor %s',
  async (mode) => {
    const t = setup('upload', moduleBytes, undefined, stamp);
    const advanced = ['adjacent', 'unlinked'].includes(mode);
    const headerHash = mode === 'same' ? stamp.headerHash : '55'.repeat(32);
    const previousHash =
      mode === 'adjacent' ? stamp.headerHash : stamp.previousHash;
    t.services.recheckDeployment.mockResolvedValue({
      source: advanced
        ? { ...t.p.source, ledger: 101, closeTime: 1000 }
        : t.p.source,
      observation: { ...t.p.observation, ledger: advanced ? 101 : 100 },
      anchor: { ...stamp, headerHash, previousHash },
    });
    if (['wrong', 'unlinked'].includes(mode)) {
      await expect(t.run()).rejects.toThrow();
      expect(t.send).not.toHaveBeenCalled();
    } else expect((await t.run()).state).toBe('pending-confirmation');
  },
);
it.each(['SUCCESS', 'FAILED'])(
  'R1 B accepts the source sequence extension with separate fee and refund processing on %s',
  async (status) => {
    const t = setup('create');
    await t.run();
    const r = await recover(
      t,
      withChanges(
        t,
        status,
        'txChangesBefore',
        sequenceChanges(t, 'existing'),
        true,
      ),
    ).run();
    expect(r.state).toBe(
      status === 'SUCCESS' ? 'confirmed-success' : 'confirmed-failure',
    );
  },
);
it.each([
  'foreign',
  'sequence',
  'balance',
  'threshold',
  'height',
  'time',
  'missing',
  'duplicate',
  'refund-in-apply',
])('R1 B blocks unsupported account effect %s', async (mode) => {
  const t = setup();
  await t.run();
  const pair = sequenceChanges(t, mode);
  const changes =
    mode === 'missing' ? [] : mode === 'duplicate' ? [...pair, ...pair] : pair;
  const result = withChanges(
    t,
    'SUCCESS',
    mode === 'refund-in-apply' ? 'txChangesAfter' : 'txChangesBefore',
    changes,
    true,
  );
  const r = recover(t, result);
  expect((await r.run()).state).toBe('unverified-history');
  expect(r.effects).not.toHaveBeenCalled();
  expect((await journal().latest(source))?.record.state).toBe(
    'pending-confirmation',
  );
});
for (const field of ['txChangesBefore', 'txChangesAfter'] as const) {
  it.each(['code', 'instance', 'ttl', 'delete', 'replace'])(
    'R1 B rejects ' + field + ' %s changes on both outcomes',
    async (mode) => {
      const t = setup(mode === 'instance' ? 'create' : 'upload');
      await t.run();
      const [resource, ttl] = metadata(t);
      if (
        !resource ||
        ttl?.type !== 'ledgerEntryCreated' ||
        ttl.created.data.type !== 'ttl'
      )
        throw Error();
      const extra =
        mode === 'code' || mode === 'instance'
          ? resource
          : mode === 'ttl'
            ? ttl
            : mode === 'delete'
              ? x.LedgerEntryChange.ledgerEntryRemoved(
                  x.LedgerKey.ttl(
                    new x.LedgerKeyTtl({
                      keyHash: ttl.created.data.value.keyHash,
                    }),
                  ),
                )
              : x.LedgerEntryChange.ledgerEntryUpdated(ttl.created);
      for (const status of ['SUCCESS', 'FAILED']) {
        const r = recover(t, withChanges(t, status, field, [extra]));
        expect((await r.run()).state).toBe('unverified-history');
        expect(r.effects).not.toHaveBeenCalled();
        expect((await journal().latest(source))?.record.state).toBe(
          'pending-confirmation',
        );
      }
    },
  );
}
it('R1 retains a published terminal outcome if the local acknowledgement is lost', async () => {
  const t = setup();
  await t.run();
  const real = journal();
  const result = await recover(t, history(t), {
    ...real,
    append: async (prev, next) => {
      await real.append(prev, next);
      throw Error();
    },
  }).run();
  expect(result.state).toBe('check-journal');
  expect((await recover(t, {}).run()).state).toBe('confirmed-success');
  expect(t.send).toHaveBeenCalledTimes(1);
});
it('R1 pins approval values across asynchronous file loading', async () => {
  const t = setup();
  const approval = { ...t.approval };
  const sent = vi.fn(async () => 'PENDING');
  const task = coordinateDeployment(t.selection, approval, t.services, sent);
  Object.assign(approval, { hash: 'aa'.repeat(32), confirm: false });
  await task;
  expect(sent).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    t.signed,
    t.approval,
    expect.anything(),
    expect.anything(),
    expect.anything(),
  );
});
function classic(t: Test) {
  const e = { ...t.p.source, balanceStroops: '10000000000' };
  const p = prepareTransaction(
    {
      version: 1,
      operation: 'CreateAccount',
      network: 'testnet',
      project: 'other',
      source: 'alias',
      sourceAddress: source,
      destination: 'target',
      destinationAddress: Keypair.fromRawEd25519Seed(
        Buffer.alloc(32, 8),
      ).publicKey(),
      startingStroops: '20000000',
      maxFeeStroops: '200',
      validForSeconds: 60,
    },
    e,
    1000,
    transactionAdapter,
  );
  return reserveRecord(
    p,
    artifactDigest(JSON.stringify(p) + '\n'),
    'synthetic',
    e,
  );
}
it('blocks deployment behind another project and classic alias', async () => {
  const t = setup();
  const a = classic(t);
  await journal().append(undefined, a);
  expect((await t.run()).state).toBe('source-reserved');
  expect(t.send).not.toHaveBeenCalled();
  expect(
    await recover(t, {})
      .run()
      .catch(() => undefined),
  ).toBeUndefined();
  expect(
    (
      await reconcileDeployment(a.hash, {
        journal: journal(),
        deploymentHistory: vi.fn(),
        deploymentEffects: vi.fn(),
      })
    ).state,
  ).toBe('historical-block');
});
it('blocks classic reservations behind a deployment', async () => {
  const t = setup();
  await t.run();
  await expect(journal().append(undefined, classic(t))).rejects.toThrow();
});
it('blocks a late artifact replacement before dispatch', async () => {
  const t = setup();
  const f = await t.services.load();
  t.services.load
    .mockResolvedValueOnce(f)
    .mockResolvedValueOnce(f)
    .mockResolvedValueOnce({ ...f, bytes: Buffer.alloc(10) });
  expect((await t.run()).state).toBe('unresolved');
  expect(t.send).not.toHaveBeenCalled();
});
it('refuses rollback of the current journal head before dispatch', async () => {
  const t = setup();
  const real = journal();
  t.services.journal.verify = async (snap) => {
    if (snap.record.state === 'submission-uncertain')
      await rename(
        join(dir, '.revive', 'transactions', 'testnet-' + source, '000002'),
        join(dir, 'removed'),
      );
    await real.verify(snap);
  };
  expect((await t.run()).state).toBe('check-journal');
  expect(t.send).not.toHaveBeenCalled();
  expect((await journal().latest(source))?.record.state).toBe('reserved');
});
if (process.env.SR_VERIFY_DEPLOYMENT === '1') {
  it('R1 checks both compiled deployment write restrictions in an isolated process', async () => {
    const bytes = await readFile(
      '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
    );
    expect(sha(bytes).toString('hex')).toBe(policy.paymentDigest);
    const t = setup('create', bytes, undefined, stamp);
    const script = `
 import assert from 'node:assert/strict'
 import {readFileSync} from 'node:fs'
 import https from 'node:https'
 import {syncBuiltinESMExports} from 'node:module'
 let calls=0
 const forbidden=()=>{calls++;throw Error('unexpected transport')}
 https.request=forbidden
 globalThis.fetch=forbidden
 syncBuiltinESMExports()
 const core=await import('./packages/core/dist/index.js')
 const adapter=await import('./packages/stellar-adapter/dist/index.js')
 const {deploymentSocket}=await import('./packages/stellar-adapter/dist/deployment-socket.js')
 const {p,selection,approval,anchor,signed,text,wasm}=JSON.parse(readFileSync(0,'utf8'))
 Date.now=()=>1000000
 const services={journal:{latest:async()=>undefined,append:forbidden},dispatch:forbidden,
 load:async()=>({intent:p.intent,text,signed,bytes:Buffer.from(wasm,'base64')}),
 verifyDeployment:adapter.verifyDeployment,recheckDeployment:async()=>({source:p.source,observation:p.observation,anchor})}
 assert.equal(core.coordinateDeployment,undefined)
 assert.equal(adapter.dispatchDeployment,undefined)
 assert.equal((await core.submitDeployment(selection,approval,services,forbidden)).state,'execution-disabled')
 assert.throws(()=>deploymentSocket('sendTransaction'),/disabled/)
 assert.equal(calls,0)
 `;
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      {
        input: JSON.stringify({
          p: t.p,
          selection: t.selection,
          approval: t.approval,
          anchor: stamp,
          signed: t.signed,
          text: deploymentText(t.p),
          wasm: bytes.toString('base64'),
        }),
        timeout: 10000,
      },
    );
    expect(result.status).toBe(0);
  }, 15000);
  it.each(['upload', 'create'] as const)(
    'races compiled classic and %s writers using reviewed WASM',
    async (kind) => {
      const bytes = await readFile(
        '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
      );
      expect(sha(bytes).toString('hex')).toBe(policy.paymentDigest);
      const t = setup(kind, bytes);
      const records: TransactionAttempt[] = [];
      const real = journal();
      t.services.journal.append = async (previous, next) => {
        records.push(next);
        return real.append(previous, next);
      };
      expect((await t.run()).state).toBe('pending-confirmation');
      const base = join(dir, 'race');
      const script =
        'import {transactionJournal} from ' +
        JSON.stringify(
          pathToFileURL(resolve('apps/cli/dist/journal.js')).href,
        ) +
        ';import {readFileSync} from "node:fs"; const j=transactionJournal(process.argv[1]);try{await j.append(undefined,JSON.parse(readFileSync(process.argv[2],"utf8")));console.log("claimed")}catch{console.log("blocked")}';
      const race = async (record: TransactionAttempt, index: number) => {
        const path = join(dir, String(index));
        await writeFile(path, JSON.stringify(record));
        return (
          await promisify(execFile)(process.execPath, [
            '--input-type=module',
            '-e',
            script,
            base,
            path,
          ])
        ).stdout.trim();
      };
      expect(
        (await Promise.all([race(records[0]!, 0), race(classic(t), 1)])).sort(),
      ).toEqual(['blocked', 'claimed']);
      expect(await transactionJournal(base).latest(source)).toBeDefined();
      const restart = join(dir, 'restart');
      expect(
        await promisify(execFile)(process.execPath, [
          '--input-type=module',
          '-e',
          script,
          restart,
          join(dir, '0'),
        ]).then((r) => r.stdout.trim()),
      ).toBe('claimed');
      expect(
        (await transactionJournal(restart).latest(source))?.record.version,
      ).toBe(4);
    },
    20000,
  );
}
it.each(['upload', 'create'] as const)(
  'previews %s with enforced auth, no claim or socket',
  async (kind) => {
    const t = setup(kind);
    mockRpc(moduleBytes, kind === 'create' ? 'active' : '', 1000, 27, true);
    for (const permit of [undefined, t.approval]) {
      const result = await submitDeployment(t.selection, permit, {
        ...t.services,
        recheckDeployment,
      });
      expect(result.state).toBe(permit ? 'execution-disabled' : 'preview');
      expect(JSON.stringify(result)).not.toContain(t.signed);
    }
    expect(await journal().latest(source)).toBeUndefined();
    expect(deploymentSocket).not.toHaveBeenCalled();
  },
);
it.each([
  { network: 'other' },
  { hash: '0'.repeat(64) },
  { operation: 'create' },
  { digest: '1'.repeat(64) },
  { confirm: false },
  { extra: true },
  { confirm: undefined },
])('rejects mismatched approval %j', async (change) => {
  const t = setup();
  await expect(
    coordinateDeployment(
      t.selection,
      { ...t.approval, ...change } as typeof t.approval,
      t.services,
      t.send,
    ),
  ).rejects.toThrow();
  expect(t.send).not.toHaveBeenCalled();
});
it('rejects inherited authorization and never promotes a preview', async () => {
  const t = setup();
  await expect(
    coordinateDeployment(
      t.selection,
      Object.create(t.approval),
      t.services,
      t.send,
    ),
  ).rejects.toThrow();
  expect(
    (await coordinateDeployment(t.selection, undefined, t.services, t.send))
      .state,
  ).toBe('preview');
  expect(t.send).not.toHaveBeenCalled();
});
it.each([
  { sequence: '1' },
  { balanceStroops: '1' },
  { baseReserveStroops: '99999999' },
  { medium: 2 },
  { low: 2 },
  { masterWeight: 2 },
  { baseFeeStroops: '110' },
  { sponsorship: true },
  { closeTime: 998 },
  { ledger: 99 },
  { liabilities: '1' },
])('blocks source drift %j', async (change) => {
  const t = setup();
  t.services.recheckDeployment.mockResolvedValue({
    source: { ...t.p.source, ...change } as typeof t.p.source,
    observation: t.p.observation,
    anchor: stamp,
  });
  await expect(t.run()).rejects.toThrow();
  expect(t.send).not.toHaveBeenCalled();
});
it.each(['active', 'occupied', 'restore', 'wrong', 'network', 'protocol'])(
  'rejects changed ledger or simulation %s',
  async (mode) => {
    const t = setup();
    mockRpc(moduleBytes, mode, 1000, mode === 'protocol' ? 30 : 27, true);
    await expect(
      recheckDeployment(t.p, t.bytes, t.signed, AbortSignal.timeout(3000)),
    ).rejects.toThrow();
  },
);
it.each(['auth', 'fee', 'result', 'resources'])(
  'fails closed on changed enforced %s',
  async (mode) => {
    const t = setup('create');
    mockRpc(moduleBytes, 'active', 1000, 27, true);
    const transport = fetch;
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
      const res = await transport(url, o);
      if (JSON.parse(String(o.body)).method !== 'simulateTransaction')
        return res;
      const body = await res.json();
      const { data, auth } = scenario('create');
      if (mode === 'auth') body.result.results[0].auth = [auth([])];
      if (mode === 'fee') {
        body.result.minResourceFee = '499';
        body.result.transactionData = data({}, 499n);
      }
      if (mode === 'resources')
        body.result.transactionData = data({ instructions: 101 });
      if (mode === 'result') body.result.results[0].xdr = 'AAAA';
      return Response.json(body);
    });
    await expect(
      recheckDeployment(t.p, t.bytes, t.signed, AbortSignal.timeout(3000)),
    ).rejects.toThrow();
  },
);
it('rejects a correctly signed substituted operation before reservation', async () => {
  const t = setup();
  t.services.load.mockResolvedValue({
    ...(await t.services.load()),
    signed: setup('create').signed,
  });
  await expect(t.run()).rejects.toThrow();
  expect(await journal().latest(source)).toBeUndefined();
});
it.each([
  'PENDING',
  'DUPLICATE',
  'ERROR',
  'TRY_AGAIN_LATER',
  'lost',
  'invalid',
])('retains %s without replay across restart', async (status) => {
  const t = setup();
  t.send.mockImplementation(async () => {
    expect((await journal().latest(source))?.record.state).toBe(
      'submission-uncertain',
    );
    if (status === 'lost') throw Error();
    return status;
  });
  const result = await t.run();
  expect(result.state).toBe(
    ['PENDING', 'DUPLICATE'].includes(status)
      ? 'pending-confirmation'
      : 'unresolved',
  );
  expect((await t.run()).state).toBe('source-reserved');
  expect(t.send).toHaveBeenCalledTimes(1);
});
it.each(['blocked', 'submission-uncertain', 'pending-confirmation'])(
  'survives interrupted publication of %s',
  async (state) => {
    const t = setup();
    const real = journal();
    if (state === 'blocked')
      t.services.recheckDeployment
        .mockResolvedValueOnce({
          source: t.p.source,
          observation: t.p.observation,
          anchor: stamp,
        })
        .mockRejectedValueOnce(Error());
    t.services.journal.append = (prev, next) => {
      if (next.state === state) throw Error();
      return real.append(prev, next);
    };
    await t.run();
    expect((await journal().latest(source))?.record.state).toBe(
      state === 'blocked'
        ? 'reserved'
        : state === 'submission-uncertain'
          ? 'blocked'
          : 'submission-uncertain',
    );
    expect(t.send).toHaveBeenCalledTimes(
      state === 'pending-confirmation' ? 1 : 0,
    );
    expect((await t.run()).state).toBe('source-reserved');
  },
);
it('checks expiration after uncertainty publication', async () => {
  const t = setup();
  const real = journal();
  t.services.journal.verify = async (snap) => {
    await real.verify(snap);
    if (snap.record.state === 'submission-uncertain')
      vi.mocked(Date.now).mockReturnValue(1060000);
  };
  expect((await t.run()).state).toBe('unresolved');
  expect(t.send).not.toHaveBeenCalled();
});
it.each(['corrupt', 'missing'])('blocks %s journal records', async (mode) => {
  const t = setup();
  await t.run();
  const path = join(
    dir,
    '.revive',
    'transactions',
    'testnet-' + source,
    '000001',
    'record.json',
  );
  if (mode === 'missing') await rename(path, join(dir, 'interrupted'));
  else await writeFile(path, '{}');
  await expect(journal().latest(source)).rejects.toThrow();
});
function metadata(t: Test, changed = false) {
  const { operation } = t.p;
  const { instance, code } = scenario(operation, t.bytes);
  const hash = new x.Hash(sha(t.bytes));
  const storage = [
    new x.ScMapEntry({
      key: x.ScVal.scvVec([x.ScVal.scvSymbol('Admin')]),
      val: new Address(source).toScVal(),
    }),
    new x.ScMapEntry({
      key: x.ScVal.scvVec([x.ScVal.scvSymbol('Amount')]),
      val: nativeToScVal(BigInt(intent.amount), { type: 'i128' }),
    }),
    new x.ScMapEntry({
      key: x.ScVal.scvVec([x.ScVal.scvSymbol('Count')]),
      val: x.ScVal.scvU64(0n),
    }),
  ];

  const val = x.ScVal.scvContractInstance(
    new x.ScContractInstance({
      executable: x.ContractExecutable.contractExecutableWasm(hash),
      storage: changed ? [] : storage,
    }),
  );
  const data =
    operation === 'create'
      ? x.LedgerEntryData.contractData(
          new x.ContractDataEntry({
            ...instance.value,
            ext: x.ExtensionPoint.v0(),
            val,
          }),
        )
      : x.LedgerEntryData.contractCode(
          new x.ContractCodeEntry({
            ext: x.ContractCodeEntryExt.v0(),
            hash,
            code: changed ? Buffer.alloc(3) : t.bytes,
          }),
        );

  const key = operation === 'create' ? instance : code;
  const ttl = x.LedgerEntryData.ttl(
    new x.TtlEntry({
      keyHash: new x.Hash(sha(key.toXdr())),
      liveUntilLedgerSeq: 200,
    }),
  );
  return [data, ttl].map((data) =>
    x.LedgerEntryChange.ledgerEntryCreated(
      new x.LedgerEntry({
        data,
        lastModifiedLedgerSeq: 101,
        ext: x.LedgerEntryExt.v0(),
      }),
    ),
  );
}
function sequenceChanges(t: Test, mode = 'valid') {
  const sourceId =
    mode === 'foreign'
      ? Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).xdrPublicKey()
      : fixture.xdrPublicKey();
  const pair = (updated: boolean) => {
    const account = new x.AccountEntry({
      accountId: sourceId,
      balance:
        BigInt(t.p.source.balanceStroops) -
        600n +
        (updated && mode === 'balance' ? 1n : 0n),
      seqNum:
        BigInt(t.p.source.sequence) +
        (updated && mode !== 'sequence' ? 1n : 0n),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Uint8Array.of(
        1,
        1,
        1,
        updated && mode === 'threshold' ? 2 : 1,
      ),
      signers: [],
      ext:
        updated || mode === 'existing'
          ? x.AccountEntryExt.v1(
              new x.AccountEntryExtensionV1({
                liabilities: new x.Liabilities({ buying: 0n, selling: 0n }),
                ext: x.AccountEntryExtensionV1Ext.v2(
                  new x.AccountEntryExtensionV2({
                    numSponsored: 0,
                    numSponsoring: 0,
                    signerSponsoringIDs: [],
                    ext: x.AccountEntryExtensionV2Ext.v3(
                      new x.AccountEntryExtensionV3({
                        ext: x.ExtensionPoint.v0(),
                        seqLedger: updated && mode !== 'height' ? 101 : 99,
                        seqTime: updated && mode !== 'time' ? 1001n : 998n,
                      }),
                    ),
                  }),
                ),
              }),
            )
          : x.AccountEntryExt.v0(),
    });
    return new x.LedgerEntry({
      data: x.LedgerEntryData.account(account),
      lastModifiedLedgerSeq: 101,
      ext: x.LedgerEntryExt.v0(),
    });
  };
  return [
    x.LedgerEntryChange.ledgerEntryState(pair(false)),
    x.LedgerEntryChange.ledgerEntryUpdated(pair(true)),
  ];
}
function history(t: Test, status = 'SUCCESS', wrong = false, changed = false) {
  const ok = status === 'SUCCESS';
  const value = wrong
    ? x.ScVal.scvVoid()
    : x.ScVal.fromXdr(scenario(t.p.operation, t.bytes).result.xdr, 'base64');
  const digest = sha(
    new x.InvokeHostFunctionSuccessPreImage({
      returnValue: value,
      events: [],
    }).toXdr(),
  );
  const outcome = ok
    ? x.InvokeHostFunctionResult.invokeHostFunctionSuccess(new x.Hash(digest))
    : x.InvokeHostFunctionResult.invokeHostFunctionTrapped();
  const results = [
    x.OperationResult.opInner(x.OperationResultTr.invokeHostFunction(outcome)),
  ];
  const resultXdr = encode(
    new x.TransactionResult({
      feeCharged: 500n,
      result: ok
        ? x.TransactionResultResult.txSuccess(results)
        : x.TransactionResultResult.txFailed(results),
      ext: x.TransactionResultExt.v0(),
    }),
  );
  const ext = x.ExtensionPoint.v0();
  const resultMetaXdr = encode(
    x.TransactionMeta.v4(
      new x.TransactionMetaV4({
        ext,
        txChangesBefore: sequenceChanges(t),
        txChangesAfter: [],
        events: [],
        diagnosticEvents: [],
        operations: ok
          ? [
              new x.OperationMetaV2({
                ext,
                changes: metadata(t, changed),
                events: [],
              }),
            ]
          : [],
        sorobanMeta: ok
          ? new x.SorobanTransactionMetaV2({
              ext: x.SorobanTransactionMetaExt.v0(),
              returnValue: value,
            })
          : null,
      }),
    ),
  );
  const base = {
    txHash: t.p.hash,
    status,
    latestLedger: 102,
    latestLedgerCloseTime: 1002,
    oldestLedger: 90,
    oldestLedgerCloseTime: 989,
  };
  return status === 'NOT_FOUND'
    ? base
    : {
        ...base,
        ledger: 101,
        applicationOrder: 1,
        createdAt: 1001,
        feeBump: false,
        envelopeXdr: t.signed,
        resultXdr,
        resultMetaXdr,
      };
}
function recover(t: Test, result: object, store: Journal = journal()) {
  vi.mocked(Date.now).mockReturnValue(1100000);
  const transport = deploymentTransport(async (req) => {
    expect(req.method).toBe('getTransaction');
    return JSON.stringify({ id: req.id, jsonrpc: '2.0', result });
  }, t.p);
  const effects = vi.fn(async () => ({
    ledger: 102,
    currentCode: 'verified',
    currentInstance: 'verified',
    initialization: 'matches-constructor',
  }));
  return {
    effects,
    run: () =>
      reconcileDeployment(t.p.hash, {
        journal: store,
        deploymentEffects: effects,
        deploymentHistory: (p, d, l, s) => transport.history(p.hash, d, l, s),
      }),
  };
}
it.each(['SUCCESS', 'FAILED', 'NOT_FOUND'])(
  'validates %s from XDR after restart and expiry',
  async (status) => {
    const t = setup('create');
    await t.run();
    const r = recover(t, history(t, status));
    const report = await r.run();
    expect(report.state).toBe(
      status === 'SUCCESS'
        ? 'confirmed-success'
        : status === 'FAILED'
          ? 'confirmed-failure'
          : 'pending-confirmation',
    );
    expect(r.effects).toHaveBeenCalledTimes(status === 'SUCCESS' ? 1 : 0);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect((await journal().latest(source))?.record.state).toBe(report.state);
  },
);
it.each([
  { resultXdr: 'AAAA' },
  { resultMetaXdr: 'AAAA' },
  { envelopeXdr: 'AAAA' },
  { txHash: '0'.repeat(64) },
  { status: 'FAILED' },
  { ledger: 100 },
  { createdAt: 1100 },
  { latestLedgerCloseTime: 900 },
  { feeBump: true },
  { extra: true },
])('rejects contradictory history %j', async (patch) => {
  const t = setup();
  await t.run();
  expect((await recover(t, { ...history(t), ...patch }).run()).state).toBe(
    'unverified-history',
  );
  expect((await journal().latest(source))?.record.state).toBe(
    'pending-confirmation',
  );
});
it.each(['create', 'upload'] as const)(
  'refuses wrong %s return even with matching success hash',
  async (kind) => {
    const t = setup(kind);
    await t.run();
    expect((await recover(t, history(t, 'SUCCESS', true)).run()).state).toBe(
      'unverified-history',
    );
  },
);
it.each(['upload', 'create'] as const)(
  'rejects substituted %s ledger changes',
  async (operation) => {
    const t = setup(operation);
    await t.run();
    expect(
      (await recover(t, history(t, 'SUCCESS', false, true)).run()).state,
    ).toBe('unverified-history');
  },
);
it.each([100, 101])(
  'requires history tip %i to agree with a decoded Testnet header',
  async (latestLedger) => {
    const t = setup();
    mockRpc();
    const calls: string[] = [];
    vi.mocked(request).mockImplementation(((
      url: string,
      _options: unknown,
      receive: (res: EventEmitter) => void,
    ) => {
      expect(url).toBe(TESTNET_RPC_URL);
      return Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: (raw: string) => {
          const { method, id, params } = JSON.parse(raw);
          calls.push(method);
          expect(params).toEqual({ hash: t.p.hash });
          const res = Object.assign(new EventEmitter(), {
            complete: true,
            statusCode: 200,
          });
          receive(res);
          const result = {
            ...history(t, 'NOT_FOUND'),
            latestLedger,
            latestLedgerCloseTime: 999,
          };
          res.emit(
            'data',
            Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, result })),
          );
          res.emit('end');
        },
      });
    }) as unknown as typeof request);
    const result = deploymentHistory(
      t.p,
      artifactDigest(t.signed),
      100,
      AbortSignal.timeout(2500),
    );
    if (latestLedger === 100)
      await expect(result).resolves.toMatchObject({ status: 'NOT_FOUND' });
    else await expect(result).rejects.toThrow();
    expect(calls).toEqual(['getTransaction']);
  },
);
it('retains uncertainty if final publication fails', async () => {
  const t = setup();
  await t.run();
  const r = recover(t, history(t), {
    ...journal(),
    append: async () => {
      throw Error();
    },
  });
  expect((await r.run()).state).toBe('check-journal');
  expect((await journal().latest(source))?.record.state).toBe(
    'pending-confirmation',
  );
  expect((await recover(t, history(t)).run()).state).toBe('confirmed-success');
});
it('separates later code mismatch from confirmed inclusion', async () => {
  const t = setup();
  await t.run();
  const r = recover(t, history(t));
  r.effects.mockResolvedValue({
    ledger: 103,
    currentCode: 'mismatch',
    currentInstance: 'absent',
    initialization: 'unverified',
  });
  expect(await r.run()).toMatchObject({ state: 'confirmed-success', exit: 2 });
  vi.mocked(Date.now).mockReturnValue(1000000);
  mockRpc(moduleBytes, 'wrong');
  expect(
    (await deploymentEffects(t.p, 100, AbortSignal.timeout(3000))).currentCode,
  ).toBe('mismatch');
});
it.each(['active', 'occupied', 'ttl'])(
  'reports independent code lifetime and instance state %s',
  async (mode) => {
    const t = setup('create');
    mockRpc(moduleBytes, mode);
    expect(
      await deploymentEffects(t.p, 100, AbortSignal.timeout(3000)),
    ).toMatchObject({
      currentCode: mode === 'ttl' ? 'lifetime-unverified' : 'verified',
      currentInstance: mode === 'occupied' ? 'verified' : 'absent',
      initialization:
        mode === 'occupied' ? 'different-or-changed' : 'unverified',
    });
  },
);
it.each([
  'PENDING',
  'DUPLICATE',
  'TRY_AGAIN_LATER',
  'ERROR',
  'bad',
  'redirect',
  'expired',
])('controlled TLS client handles %s once', async (mode) => {
  const t = setup();
  const bodies: string[] = [];
  vi.mocked(deploymentSocket).mockImplementation(
    (method, url, options, receive) => {
      expect(method).toBe('sendTransaction');
      expect(url).toBe(TESTNET_RPC_URL);
      expect(options.agent).toBe(false);
      const socket = Object.assign(new EventEmitter(), { authorized: true });
      const req = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: (raw: string) => {
          bodies.push(raw);
          const res = Object.assign(new EventEmitter(), {
            statusCode: mode === 'redirect' ? 307 : 200,
            complete: true,
            destroy: vi.fn(),
          });
          receive(res as never);
          const result = {
            hash: t.p.hash,
            latestLedger: 100,
            latestLedgerCloseTime: 999,
            status: mode,
            ...(mode === 'ERROR'
              ? {
                  errorResultXdr: encode(
                    new x.TransactionResult({
                      feeCharged: 0n,
                      result: x.TransactionResultResult.txBadSeq(),
                      ext: x.TransactionResultExt.v0(),
                    }),
                  ),
                }
              : {}),
          };
          res.emit(
            'data',
            Buffer.from(
              mode === 'bad'
                ? '{"id":1,"id":1}'
                : JSON.stringify({ id: 1, jsonrpc: '2.0', result }),
            ),
          );
          res.emit('end');
        },
      });
      queueMicrotask(() => {
        req.emit('socket', socket);
        if (mode === 'expired') vi.mocked(Date.now).mockReturnValue(1060000);
        socket.emit('secureConnect');
      });
      return req as never;
    },
  );
  const result = await coordinateDeployment(
    t.selection,
    t.approval,
    t.services,
    dispatchDeployment,
  );
  expect(bodies).toHaveLength(mode === 'expired' ? 0 : 1);
  if (bodies[0])
    expect(JSON.parse(bodies[0])).toMatchObject({
      method: 'sendTransaction',
      params: { transaction: t.signed },
    });
  expect(result).toMatchObject({
    acknowledgement: ['bad', 'redirect', 'expired'].includes(mode)
      ? 'unknown'
      : mode,
  });
});
it.each([
  ['submit-deployment', 'secret', '--execute'],
  ['reconcile-deployment', '--hash', 'secret', '--json'],
  ['reconcile-deployment', '--hash', 'secret', '--hash', 'secret'],
])('rejects malformed CLI %s without echo', async (...args) => {
  let output = '';
  const log = (v: string) => {
    output += v;
  };
  expect(await runCli(args, { out: log, err: log })).toBe(1);
  expect(output).not.toContain('secret');
  if (args.includes('--json')) expect(JSON.parse(output).exit).toBe(1);
});
