import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  Keypair,
  Networks,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  link,
  symlink,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rename,
  rm,
  readdir,
  access,
} from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { request } from 'node:https';
import {
  transition,
  encodeRecord,
  artifactDigest,
  createPlan,
  parseBlueprint,
  prepareTransaction,
  transactionIntent,
  reserveRecord,
  submitCreation,
  reconcileCreation,
  type CreationServices,
  type Approval,
  type Journal,
} from '../core/src/index.js';
import { transactionJournal } from '../../apps/cli/src/journal.js';
import {
  transactionAdapter as adapter,
  lifecycleTransport,
  creationGateway,
  type RpcExchange,
} from './src/index.js';

const now = 1800000000;
let cwd: string;
const moduleURL = (file: string) =>
  JSON.stringify(pathToFileURL(resolve(file)).href);
const node = promisify(execFile);
beforeEach(async () => {
  cwd = await mkdtemp(resolve('sr004b-test-'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now * 1000);
  vi.stubGlobal('fetch', () => {
    throw new Error('Network disabled');
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(cwd, { recursive: true, force: true });
});
function fixture(
  project = 'demo',
  alias = 'admin',
  seed = 7,
  sequence = '9007199254740993',
  stamp = now,
) {
  const master = Keypair.fromRawEd25519Seed(Buffer.alloc(32, seed));
  const sourceAddress = master.publicKey(),
    destinationAddress = Keypair.fromRawEd25519Seed(
      Buffer.alloc(32, 8),
    ).publicKey();
  const blueprint =
    'version: 1\nproject: ' +
    project +
    '\nnetwork: testnet\naccounts: [{name: ' +
    alias +
    '}, {name: target}]';
  const plan = createPlan(parseBlueprint(blueprint));
  const bindings = JSON.stringify({
    version: 1,
    network: 'testnet',
    project,
    accounts: { [alias]: sourceAddress, target: destinationAddress },
  });
  const intent = transactionIntent(
    plan,
    bindings,
    {
      source: alias,
      destination: 'target',
      startingBalance: '10',
      maxFeeStroops: '200',
      validForSeconds: 120,
    },
    adapter.valid,
  );
  const e = {
    state: 'present' as const,
    address: sourceAddress,
    sequence,
    balanceStroops: '100000000000',
    ledger: 100,
    closeTime: stamp - 1,
    baseFeeStroops: '100',
    baseReserveStroops: '5000000',
    masterWeight: 1,
    medium: 1,
    low: 1,
    extraSigners: 0 as const,
    liabilities: '0' as const,
    sponsorship: false as const,
    subentries: 0 as const,
  };
  const p = prepareTransaction(intent, e, stamp, adapter);
  const artifact = JSON.stringify(p) + '\n',
    digest = artifactDigest(artifact);
  const tx = TransactionBuilder.fromXdr(p.unsignedXdr, Networks.TESTNET);
  tx.sign(master);
  const signed = tx.toXdr();
  const input = { artifact, digest, signed, plan, bindings };
  const approval: Approval = {
    hash: p.hash,
    network: 'testnet',
    submit: true,
    digest,
  };
  const record = reserveRecord(p, digest, signed, e);
  return {
    e,
    p,
    record,
    input,
    approval,
    blueprint,
    sourceAddress,
    destinationAddress,
  };
}
type Fixture = ReturnType<typeof fixture>;
function response(f: Fixture, status: string) {
  const common = { latestLedger: 103, latestLedgerCloseTime: now + 5 };
  if (['PENDING', 'DUPLICATE', 'TRY_AGAIN_LATER', 'ERROR'].includes(status))
    return { ...common, hash: f.p.hash, status };
  const base = {
    ...common,
    oldestLedger: 1,
    oldestLedgerCloseTime: '1',
    txHash: f.p.hash,
  };
  if (['NOT_FOUND', 'reset', 'missing'].includes(status))
    return {
      ...base,
      status: 'NOT_FOUND',
      latestLedger: status === 'reset' ? 90 : 103,
      oldestLedger: status === 'missing' ? 102 : 1,
      oldestLedgerCloseTime: status === 'missing' ? String(now + 2) : '1',
    };
  const ok = status !== 'FAILED';
  const op = ok
    ? xdr.CreateAccountResult.createAccountSuccess()
    : xdr.CreateAccountResult.createAccountUnderfunded();
  const results = [
    xdr.OperationResult.opInner(xdr.OperationResultTr.createAccount(op)),
  ];
  const result = new xdr.TransactionResult({
    feeCharged: 100n,
    result:
      status === 'unsupported'
        ? xdr.TransactionResultResult.txBadSeq()
        : ok
          ? xdr.TransactionResultResult.txSuccess(results)
          : xdr.TransactionResultResult.txFailed(results),
    ext: xdr.TransactionResultExt.v0(),
  });
  return {
    ...base,
    status: ok ? 'SUCCESS' : 'FAILED',
    txHash: status === 'wrong' ? '0'.repeat(64) : f.p.hash,
    ledger: ok && status !== 'later-success' ? 101 : 102,
    createdAt: String(ok ? now + 1 : now + 2),
    feeBump: false,
    applicationOrder: 1,
    envelopeXdr: status === 'unsigned' ? f.p.unsignedXdr : f.input.signed,
    resultXdr: result.toXdr('base64'),
  };
}
function setup(f: Fixture, ...statuses: string[]) {
  const calls: string[] = [];
  const journal = transactionJournal(join(cwd, '.revive'));
  const raw: RpcExchange = async (req) => {
    calls.push(req.method);
    if (req.method === 'sendTransaction') {
      const held = await journal.find(f.p.hash);
      if (held?.record.state !== 'submission-uncertain')
        throw new Error('Missing reservation');
    }
    const status = statuses.shift();
    if (status === 'loss' || !status) throw new Error('sensitive-body');
    if (status === 'bad') return '{';
    if (status === 'timeout') return new Promise(() => {});
    return JSON.stringify({
      jsonrpc: '2.0',
      id: req.id,
      result: response(f, status),
    });
  };
  const rpc = lifecycleTransport(raw);
  const pair = {
    source: f.e,
    destination: {
      address: f.destinationAddress,
      state: 'absent',
      ledger: f.e.ledger,
    },
  };
  const services: CreationServices = {
    adapter,
    journal,
    observe: async () => pair,
    destination: async () => ({ state: 'absent', ledger: 103 }),
    history: rpc.history,
    dispatch: (p, signed, _a, _r, signal) => rpc.send(signed, p.hash, signal),
  };
  return { services, calls, journal, pair };
}
it('previews without local state or dispatch and validates exact operator selections', async () => {
  const f = fixture(),
    { services, calls } = setup(f);
  expect(await submitCreation(f.input, undefined, services)).toMatchObject({
    state: 'preview-ready',
    exit: 0,
  });
  for (const patch of [
    { hash: 'wrong' },
    { digest: 'bad' },
    { network: 'mainnet' },
    { submit: false },
  ]) {
    expect(
      (
        await submitCreation(
          f.input,
          Object.assign({}, f.approval, patch),
          services,
        )
      ).exit,
    ).toBe(1);
  }
  for (const patch of [
    { bindings: fixture('different').input.bindings },
    { artifact: f.input.artifact + ' ' },
    { digest: 'bad' },
    { signed: f.p.unsignedXdr },
    { signed: fixture('different', 'other', 9).input.signed },
  ]) {
    expect(
      (await submitCreation({ ...f.input, ...patch }, f.approval, services))
        .exit,
    ).toBe(1);
  }
  expect(calls).toEqual([]);
  expect(await readdir(cwd)).toEqual([]);
});
it('blocks stale, mismatched, unauthorized or unaffordable fresh evidence before reservation', async () => {
  const f = fixture(),
    { services, calls, pair } = setup(f);
  for (const patch of [
    { state: 'absent' },
    { state: 'unknown' },
    { address: f.destinationAddress },
    { masterWeight: 0 },
    { low: 2 },
    { medium: 2 },
    { sequence: '2' },
    { balanceStroops: '1' },
    { baseFeeStroops: '101' },
    { baseReserveStroops: '4999999' },
    { ledger: 99 },
    { closeTime: now - 31 },
    { ledger: 101, closeTime: now, masterWeight: 2 },
  ]) {
    services.observe = async () => ({ ...pair, source: { ...f.e, ...patch } });
    expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  }
  for (const change of [
    { state: 'unknown' },
    { address: f.sourceAddress },
    { ledger: 101 },
  ]) {
    services.observe = async () => ({
      ...pair,
      destination: { ...pair.destination, ...change },
    });
    expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  }
  services.observe = async () => ({
    ...pair,
    destination: { ...pair.destination, state: 'present' },
  });
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    state: 'present-unattributed',
    requests: 0,
    exit: 0,
  });
  expect(calls).toEqual([]);
  expect(await readdir(cwd)).toEqual([]);
});
it('retains the reservation when the sequence changes between inspections', async () => {
  const f = fixture(),
    { services, calls, pair, journal } = setup(f);
  let n = 0;
  services.observe = async () =>
    ++n === 1 ? pair : { ...pair, source: { ...f.e, sequence: '456' } };
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  expect((await journal.find(f.p.hash))?.record).toMatchObject({
    state: 'blocked',
    diagnostic: { stage: 'final-inspection', reason: 'source-sequence' },
  });
  expect(calls).toEqual([]);
});
it('persists one acknowledged attempt before confirming and allows only a higher sequence', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f, 'PENDING', 'SUCCESS');
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    state: 'confirmed-success',
    ledger: 101,
    requests: 1,
    exit: 0,
  });
  expect(calls).toEqual(['sendTransaction', 'getTransaction']);
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  vi.setSystemTime((now + 1) * 1000);
  const second = fixture('another', 'another', 7, '9007199254740994');
  const next = setup(second, 'DUPLICATE', 'FAILED');
  next.services.observe = async () => ({
    source: { ...second.e, ledger: 101, closeTime: now + 1 },
    destination: { ...next.pair.destination, ledger: 101 },
  });
  expect(
    await submitCreation(second.input, second.approval, next.services),
  ).toMatchObject({
    state: 'confirmed-failure',
    exit: 4,
    acknowledgement: 'DUPLICATE',
  });
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'confirmed-success',
  );
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
    'confirmed-failure',
  );
});
it('retains uncertainty after connection loss, blocks aliases and reconciles without signed files after expiry', async () => {
  const f = fixture(),
    first = setup(f, 'loss');
  expect((await submitCreation(f.input, f.approval, first.services)).exit).toBe(
    3,
  );
  const alias = fixture('other', 'payer');
  expect(
    (await submitCreation(alias.input, alias.approval, first.services)).state,
  ).toBe('source-reserved');
  expect(first.calls).toEqual(['sendTransaction']);
  vi.setSystemTime((now + 500) * 1000);
  const restart = setup(f, 'SUCCESS');
  expect(await reconcileCreation(f.p.hash, restart.services)).toMatchObject({
    exit: 0,
    state: 'confirmed-success',
    requests: 0,
  });
  expect(restart.calls).toEqual(['getTransaction']);
});
it('does not unlock after missing history, reset, malformed or unattributed evidence', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(
      f,
      'ERROR',
      'NOT_FOUND',
      'missing',
      'reset',
      'wrong',
      'bad',
      'unsigned',
      'unsupported',
    );
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(3);
  services.destination = async () => ({ state: 'present', ledger: 103 });
  for (const reason of [
    'present-unattributed',
    'history-unavailable',
    'possible-reset',
    'outcome-unknown',
    'outcome-unknown',
    'outcome-unknown',
    'outcome-unknown',
  ]) {
    expect((await reconcileCreation(f.p.hash, services)).state).toBe(reason);
  }
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
    'unresolved',
  );
  expect(calls.filter((c) => c === 'sendTransaction')).toHaveLength(1);
});
it('recovers failed terminal persistence using lookup only', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f, 'PENDING', 'SUCCESS', 'SUCCESS');
  const failing: Journal = {
    ...journal,
    append: async (prev, record) => {
      if (record.state === 'confirmed-success') throw new Error('disk full');
      return journal.append(prev, record);
    },
  };
  expect(
    (
      await submitCreation(f.input, f.approval, {
        ...services,
        journal: failing,
      })
    ).exit,
  ).toBe(3);
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'pending-confirmation',
  );
  expect((await reconcileCreation(f.p.hash, services)).exit).toBe(0);
  expect(calls).toEqual([
    'sendTransaction',
    'getTransaction',
    'getTransaction',
  ]);
});
it('coordinates independent processes across aliases and projects while allowing a second source', async () => {
  const a = fixture(),
    b = fixture('other', 'payer'),
    c = fixture('third', 'payer', 9);
  const script = `
 import {transactionJournal} from ${moduleURL('apps/cli/dist/journal.js')};
 const journal=transactionJournal();
 try{await journal.append(undefined,JSON.parse(process.argv[1]));console.log('reserved');}
 catch{console.log('blocked');}
 `;
  const reserve = async (f: Fixture) =>
    (
      await node(
        process.execPath,
        ['--input-type=module', '-e', script, JSON.stringify(f.record)],
        { cwd, timeout: 20000 },
      )
    ).stdout.trim();
  const [one, two, independent, later, identical] = await Promise.all([
    reserve(a),
    reserve(b),
    reserve(c),
    reserve(fixture('later', 'alias', 7, '9007199254740995')),
    reserve(a),
  ]);
  expect([one, two, later, identical].sort()).toEqual([
    'blocked',
    'blocked',
    'blocked',
    'reserved',
  ]);
  expect(independent).toBe('reserved');
  const { journal, services, calls } = setup(a);
  expect((await journal.latest(a.sourceAddress))?.record.state).toBe(
    'reserved',
  );
  expect((await submitCreation(a.input, a.approval, services)).exit).toBe(2);
  expect(calls).toEqual([]);
}, 30000);
it('detects replacement of files or source directories and retains corrupt records', async () => {
  for (const kind of ['file', 'directory', 'duplicate', 'oversize']) {
    const f = fixture(),
      base = join(cwd, kind),
      journal = transactionJournal(base);
    const saved = await journal.append(undefined, f.record);
    const folder = join(base, 'transactions', 'testnet-' + f.sourceAddress);
    const path = join(folder, '000001', 'record.json');
    const text = await readFile(path, 'utf8');
    expect(text.includes(f.input.signed)).toBe(false);
    if (kind === 'directory') {
      await rename(folder, folder + '-old');
      await mkdir(join(folder, '000001'), { recursive: true });
      await writeFile(path, text);
    } else if (kind === 'file') {
      await rename(path, path + '.old');
      await writeFile(path, text);
    } else {
      const corrupt =
        kind === 'duplicate'
          ? text.replace('{', '{"checksum":"x",')
          : 'x'.repeat(4097);
      await writeFile(path, corrupt);
      await expect(journal.latest(f.sourceAddress)).rejects.toThrow();
      expect((await readFile(path, 'utf8')) === corrupt).toBe(true);
    }
    await expect(journal.verify(saved)).rejects.toThrow();
  }
});
it('blocks a failed reservation or final integrity check without dispatch', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f);
  const fail = async () => {
    throw new Error('disk');
  };
  for (const patch of [{ append: fail }, { verify: fail }]) {
    const report = await submitCreation(f.input, f.approval, {
      ...services,
      journal: { ...journal, ...patch },
    });
    expect(report).toMatchObject({
      requests: 0,
      exit: 2,
      reason: patch.append ? 'journal-publication' : 'reservation-integrity',
    });
  }
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
    'submission-uncertain',
  );
  expect(calls).toEqual([]);
});
it('stops when the destination appears during the final inspection', async () => {
  const f = fixture(),
    { services, calls, pair, journal } = setup(f);
  let reads = 0;
  services.observe = async () =>
    ++reads === 1
      ? pair
      : {
          source: { ...f.e, ledger: 101, closeTime: now },
          destination: { ...pair.destination, ledger: 101, state: 'present' },
        };
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    requests: 0,
    state: 'present-unattributed',
  });
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe('blocked');
  expect(calls).toEqual([]);
});
it('retains a stalled dispatch after the deadline, with no automatic retry', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f);
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  let started!: () => void;
  const wait = new Promise<void>((resolve) => {
    started = resolve;
  });
  services.dispatch = async () => {
    calls.push('attempt');
    started();
    return new Promise(() => {});
  };
  const pending = submitCreation(f.input, f.approval, services);
  await wait;
  await vi.advanceTimersByTimeAsync(8100);
  expect((await pending).exit).toBe(3);
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
    'submission-uncertain',
  );
  expect(calls).toEqual(['attempt']);
});
function handshake(req: EventEmitter, before = () => {}) {
  queueMicrotask(() => {
    const socket = Object.assign(new EventEmitter(), { authorized: true });
    req.emit('socket', socket);
    before();
    socket.emit('secureConnect');
  });
}
it('exercises the fixed HTTPS gateway with only a fake requester, no redirects or retries', async () => {
  const f = fixture(),
    calls: string[] = [];
  let code = 200;
  const fake = (
    url: string,
    options: { method: string; agent: boolean },
    callback: (res: EventEmitter) => void,
  ) => {
    const req = Object.assign(new EventEmitter(), {
      end(body: string) {
        calls.push(url + ' ' + options.method + ' ' + options.agent);
        const msg = JSON.parse(body);
        const res = Object.assign(new EventEmitter(), {
          complete: true,
          statusCode: code,
          destroy() {},
        });
        callback(res);
        const result = response(
          f,
          msg.method === 'sendTransaction' ? 'PENDING' : 'SUCCESS',
        );
        res.emit(
          'data',
          Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })),
        );
        res.emit('end');
      },
    });
    handshake(req);
    return req;
  };
  const gateway = creationGateway((_method, ...args) =>
    (fake as unknown as typeof request)(...args),
  );
  const { services } = setup(f);
  expect(
    (
      await submitCreation(f.input, f.approval, {
        ...services,
        dispatch: gateway.dispatch,
        history: gateway.history,
      })
    ).state,
  ).toBe('confirmed-success');
  expect(calls).toEqual(
    Array(2).fill('https://soroban-testnet.stellar.org POST false'),
  );
  code = 307;
  await expect(
    gateway.history(
      f.p.hash,
      f.record.signedDigest,
      100,
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(calls.length).toBe(3);
});
it('batches both account keys, checks the passphrase before reading and rejects unknown destinations', async () => {
  const f = fixture(),
    gateway = creationGateway(() => {
      throw new Error();
    });
  for (const network of ['wrong', Networks.TESTNET]) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_: string, opts: RequestInit) => {
      const req = JSON.parse(String(opts.body));
      calls.push(req.method);
      if (req.method === 'getLedgerEntries')
        calls.push(String(req.params.keys.length));
      return Response.json({
        jsonrpc: '2.0',
        id: req.id,
        result:
          req.method === 'getNetwork'
            ? { passphrase: network, protocolVersion: 30 }
            : { latestLedger: 100, entries: null },
      });
    });
    await expect(
      gateway.observe(f.sourceAddress, f.destinationAddress),
    ).rejects.toThrow();
    expect(calls).toEqual(
      network === 'wrong'
        ? ['getNetwork']
        : ['getNetwork', 'getLedgerEntries', '2'],
    );
  }
});
async function compiled(f: Fixture) {
  const path = '.stellar-transactions/demo.prepared.json',
    signature = '.stellar-transactions/demo.signed.xdr';
  await mkdir(join(cwd, '.stellar-transactions'), { recursive: true });
  await writeFile(join(cwd, path), f.input.artifact);
  await writeFile(join(cwd, signature), f.input.signed);
  await writeFile(join(cwd, 'project.yaml'), f.blueprint);
  await writeFile(join(cwd, 'bindings.json'), f.input.bindings);
  const preview = [
    'submit-transaction',
    path,
    '--signed',
    signature,
    '--digest',
    f.input.digest,
    '--blueprint',
    'project.yaml',
    '--bindings',
    'bindings.json',
    '--json',
  ];
  const execute = [
    ...preview,
    '--confirm-testnet-submission',
    '--expected-hash',
    f.p.hash,
  ];
  const reconcile = ['reconcile-transaction', '--hash', f.p.hash, '--json'];
  const harness = `
 import {readFileSync} from 'node:fs';
 import https from 'node:https';
 import fs from 'node:fs/promises';
 const {mode,source,destination,stamp,ack,history}=JSON.parse(readFileSync(0,'utf8'));
 const originalOpen=fs.open;
 fs.open=async(path,...options)=>{
   const file=await originalOpen(path,...options);
   if((mode==='grow-artifact'&&path.endsWith('.signed.xdr'))||(mode==='grow-record'&&path.endsWith('record.json'))){
     const read=file.read.bind(file);
     file.read=async(...args)=>{
       file.read=read;await fs.appendFile(path,' ');return read(...args);
     };
   }
   return file;
 };
 const rename=fs.rename;
 fs.rename=async(from,to)=>{
 if(mode==='publish'&&to.endsWith('000001'))process.exit(83);
 if(mode==='ack'&&to.endsWith('000003'))process.exit(84);
 if(mode==='terminal'&&to.endsWith('000004'))process.exit(85);
 await rename(from,to);
 if(mode==='uncertain'&&to.endsWith('000002'))process.exit(86);
 };
 import {syncBuiltinESMExports} from 'node:module';
 const forbidden=()=>process.exit(99);
 globalThis.fetch=forbidden;
 https.request=forbidden;
 syncBuiltinESMExports();
 const {runCli}=await import(${moduleURL('apps/cli/dist/cli.js')});
 Date.now=()=>stamp*1000;
 let reads=0,writes=0;
 const controlled={
 observe:async()=>{
 if(mode==='initial')process.exit(87);
 if(++reads===2&&mode==='before')process.exit(81);
 if(reads===2&&mode==='sequence')return {source:{...source,sequence:'456'},destination};
 return {source,destination};
 },
 destination:async()=>({state:'present',ledger:103}),
 exchange:async req=>{
 if(mode==='lookup'&&req.method==='getTransaction')process.exit(88);
 if(req.method==='sendTransaction'){
 if(++writes>1||mode==='restart'||mode==='preview')process.exit(98);
 if(mode==='after')process.exit(82);
 }
 return JSON.stringify({jsonrpc:'2.0',id:req.id,result:req.method==='sendTransaction'?ack:history});
 }};
 process.exitCode=await runCli(process.argv.slice(1),{out:s=>process.stdout.write(s),err:s=>process.stderr.write(s)},undefined,undefined,undefined,undefined,controlled);
 `;
  function payload(mode: string) {
    const data = {
      mode,
      source:
        mode === 'higher' ? { ...f.e, ledger: 104, closeTime: now + 501 } : f.e,
      destination: {
        address: f.destinationAddress,
        ledger: mode === 'higher' ? 104 : 100,
        state: 'absent',
      },
      stamp:
        mode === 'restart' ? now + 500 : mode === 'higher' ? now + 501 : now,
      ack:
        mode === 'higher'
          ? {
              ...response(f, 'TRY_AGAIN_LATER'),
              latestLedger: 104,
              latestLedgerCloseTime: now + 501,
            }
          : response(f, mode === 'ambiguous' ? 'TRY_AGAIN_LATER' : 'PENDING'),
      history: response(f, mode === 'failure' ? 'FAILED' : 'SUCCESS'),
    };
    return JSON.stringify(data);
  }
  function race(args: string[], mode: string) {
    return new Promise<number | null>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--input-type=module', '-e', harness, ...args],
        { cwd, timeout: 20000, stdio: ['pipe', 'ignore', 'ignore'] },
      );
      child.on('error', reject);
      child.on('close', resolve);
      child.stdin.end(payload(mode));
    });
  }
  function run(args: string[], mode: string) {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', harness, ...args],
      { cwd, encoding: 'utf8', timeout: 20000, input: payload(mode) },
    );
    expect(Boolean(result.error)).toBe(false);
    expect((result.stdout + result.stderr).includes(f.input.signed)).toBe(
      false,
    );
    return {
      code: result.status,
      report: result.stdout ? JSON.parse(result.stdout) : null,
    };
  }
  return { preview, execute, reconcile, run, race };
}
it('compiled CLI preview and incomplete approvals leave no journal, then one controlled request confirms', async () => {
  const { run, preview, execute } = await compiled(fixture());
  expect(run(preview, 'preview')).toMatchObject({
    code: 0,
    report: { state: 'preview-ready', requests: 0 },
  });
  expect(
    run([...preview, '--confirm-testnet-submission'], 'preview').code,
  ).toBe(1);
  expect(
    run([...preview, '--expected-hash', 'a'.repeat(64)], 'preview').code,
  ).toBe(1);
  await expect(access(join(cwd, '.revive'))).rejects.toThrow();
  expect(run(execute, 'success')).toMatchObject({
    code: 0,
    report: { state: 'confirmed-success', requests: 1, ledger: 101 },
  });
}, 60000);
it.each([
  ['before', 81, 'reserved'],
  ['after', 82, 'submission-uncertain'],
  ['uncertain', 86, 'submission-uncertain'],
  ['ack', 84, 'submission-uncertain'],
  ['lookup', 88, 'pending-confirmation'],
  ['terminal', 85, 'pending-confirmation'],
] as const)(
  'retains the durable record when a compiled process exits %s dispatch',
  async (mode, code, state) => {
    const f = fixture(),
      { run, execute, reconcile } = await compiled(f);
    expect(run(execute, mode).code).toBe(code);
    expect((await setup(f).journal.find(f.p.hash))?.record.state).toBe(state);
    expect(run(execute, 'preview').code).toBe(2);
    await rm(join(cwd, '.stellar-transactions'), { recursive: true });
    const result = run(reconcile, 'restart');
    expect(result).toMatchObject({
      code: mode === 'before' ? 3 : 0,
      report: {
        state: mode === 'before' ? 'reserved' : 'confirmed-success',
        requests: 0,
      },
    });
  },
  60000,
);
it('compiled CLI distinguishes an ambiguous acknowledgement from a ledger failure', async () => {
  const { run, execute, reconcile } = await compiled(fixture());
  expect(run(execute, 'ambiguous')).toMatchObject({
    code: 3,
    report: { requests: 1, state: 'outcome-unknown' },
  });
  expect(run(reconcile, 'failure')).toMatchObject({
    code: 4,
    report: { requests: 0, state: 'confirmed-failure' },
  });
}, 60000);
it('caps pending polling and retains the lock even after validity expires', async () => {
  const f = fixture(),
    { calls, journal, services } = setup(
      f,
      'PENDING',
      'NOT_FOUND',
      'NOT_FOUND',
      'NOT_FOUND',
      'NOT_FOUND',
    );
  const result = await submitCreation(f.input, f.approval, services);
  expect(result).toMatchObject({ exit: 3, state: 'pending-confirmation' });
  expect(calls).toEqual([
    'sendTransaction',
    'getTransaction',
    'getTransaction',
    'getTransaction',
  ]);
  vi.setSystemTime((now + 150) * 1000);
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(1);
  expect((await reconcileCreation(f.p.hash, services)).exit).toBe(3);
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'pending-confirmation',
  );
  expect(calls.filter((c) => c === 'sendTransaction')).toHaveLength(1);
});
it('rechecks expiration after durable recording without dispatching expired authorization', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f);
  services.journal = {
    ...journal,
    verify: async (snapshot) => {
      await journal.verify(snapshot);
      vi.setSystemTime((now + 120) * 1000);
    },
  };
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    exit: 2,
    requests: 0,
  });
  expect(calls).toEqual([]);
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'submission-uncertain',
  );
});
it('reports an existing destination even after another transaction consumed the sequence', async () => {
  const f = fixture(),
    { services, calls, pair } = setup(f);
  services.observe = async () => ({
    source: {
      ...f.e,
      sequence: f.record.sequence,
      ledger: 101,
      closeTime: now,
    },
    destination: { ...pair.destination, ledger: 101, state: 'present' },
  });
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    state: 'present-unattributed',
    exit: 0,
    requests: 0,
  });
  expect(calls).toEqual([]);
});
function ledgerFixture(
  f: Fixture,
  ledger = 100,
  parent: Uint8Array = new Uint8Array(32),
) {
  const zeros = new Uint8Array(32);
  const header = new xdr.LedgerHeader({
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

  const latest = {
    protocolVersion: 30,
    sequence: ledger,
    closeTime: now + ledger - 101,
    headerXdr: header.toXdr('base64'),
    id: createHash('sha256').update(header.toXdr()).digest('hex'),
  };
  function entry(address: string) {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    const account = new xdr.AccountEntry({
      accountId,
      balance:
        address === f.sourceAddress ? BigInt(f.e.balanceStroops) : 10000000n,
      seqNum: BigInt(f.e.sequence),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Uint8Array.of(1, 1, 1, 1),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
    });
    return {
      key: xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })).toXdr(
        'base64',
      ),
      xdr: xdr.LedgerEntryData.account(account).toXdr('base64'),
      lastModifiedLedgerSeq: 99,
    };
  }
  const source = entry(f.sourceAddress),
    target = entry(f.destinationAddress);
  return { source, target, latest };
}
it('matches both keys in a single ledger even when the destination entry arrives first', async () => {
  const f = fixture();
  const gateway = creationGateway(() => {
    throw new Error('Disabled');
  });
  const { source, target, latest } = ledgerFixture(f);
  for (const entries of [
    [source],
    [target, source],
    [source, source],
    [source, { ...target, key: 'unexpected' }],
    [{ ...source, xdr: target.xdr }],
    [target],
  ]) {
    vi.stubGlobal('fetch', async (_: string, opts: RequestInit) => {
      const req = JSON.parse(String(opts.body));
      const result =
        req.method === 'getNetwork'
          ? { passphrase: Networks.TESTNET, protocolVersion: 30 }
          : req.method === 'getLedgerEntries'
            ? { latestLedger: 100, entries }
            : latest;
      return Response.json({ jsonrpc: '2.0', id: req.id, result });
    });
    const pair = gateway.observe(f.sourceAddress, f.destinationAddress);
    if (
      !entries.includes(source) ||
      entries.some(
        (entry, index) =>
          entry !== target &&
          (entry !== source || index !== entries.indexOf(source)),
      )
    )
      await expect(pair).rejects.toThrow();
    else
      expect(await pair).toMatchObject({
        source: f.e,
        destination: {
          address: f.destinationAddress,
          state: entries.includes(target) ? 'present' : 'absent',
          ledger: 100,
        },
      });
  }
});
it('separates pre-reservation death from interrupted claim publication', async () => {
  const f = fixture(),
    { execute, run } = await compiled(f);
  expect(run(execute, 'initial').code).toBe(87);
  expect(await setup(f).journal.latest(f.sourceAddress)).toBeUndefined();
  expect(run(execute, 'publish').code).toBe(83);
  await expect(setup(f).journal.latest(f.sourceAddress)).rejects.toThrow();
  expect(run(execute, 'preview').code).toBe(2);
}, 30000);

it('rejects accessor inputs and a substituted durable dispatch identity', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f);
  const trap = vi.fn(() => f.input.signed);
  const input = Object.defineProperty({ ...f.input }, 'signed', { get: trap });
  expect((await submitCreation(input, f.approval, services)).exit).toBe(1);
  expect(trap).not.toHaveBeenCalled();
  const verify = journal.verify;
  journal.verify = async (saved) => {
    await verify(saved);
    saved.record.id = fixture().record.id;
  };
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
  expect(calls).toEqual([]);
});

it('blocks contradictory same-ledger presence and broken header continuity', async () => {
  for (const kind of ['appearance', 'fork', 'parent', 'regression']) {
    const f = fixture(),
      { pair, services, calls } = setup(f);
    services.journal = transactionJournal(join(cwd, kind));
    let n = 0;
    services.observe = async () => {
      const ledger =
        kind === 'regression'
          ? n === 0
            ? 101
            : 100
          : kind === 'parent' && n
            ? 101
            : 100;
      return {
        source: {
          ...pair.source,
          ledger,
          closeTime: ledger === 100 ? now - 1 : now,
        },
        headerHash: ++n === 1 || kind === 'appearance' ? 'a' : 'b',
        previousHash: 'x',
        destination: {
          ...pair.destination,
          ledger,
          state: n === 2 && kind === 'appearance' ? 'present' : 'absent',
        },
      };
    };
    expect((await submitCreation(f.input, f.approval, services)).exit).toBe(2);
    expect(calls).toEqual([]);
  }
});

it('detects damaged slots, rewritten linkage, hidden or displaced history and unsafe links', async () => {
  const f = fixture();
  for (const kind of [
    'first',
    'middle',
    'last',
    'chain',
    'missing',
    'extra',
    'staged',
    'tail',
    'moved',
    'hardlink',
    'junction',
    'utf8',
  ]) {
    const base = join(cwd, kind),
      journal = transactionJournal(base);
    const a = await journal.append(undefined, f.record);
    const b = await journal.append(
      a,
      transition(a.record, 'submission-uncertain'),
    );
    const c = await journal.append(b, transition(b.record, 'unresolved'));
    const root = join(base, 'transactions'),
      dir = join(root, 'testnet-' + f.sourceAddress),
      slot = join(dir, '000002'),
      path = join(slot, 'record.json');
    if (kind === 'chain')
      await writeFile(
        path,
        encodeRecord({ ...b.record, previous: '0'.repeat(64) }),
      );
    else if (kind === 'missing') await rename(slot, join(base, 'away'));
    else if (kind === 'tail')
      await rename(join(dir, '000003'), join(base, 'away'));
    else if (kind === 'extra') await mkdir(join(slot, 'hidden'));
    else if (kind === 'staged')
      await rename(slot, join(dir, 'stage-' + a.record.id));
    else if (kind === 'moved')
      await rename(dir, join(root, 'testnet-' + f.destinationAddress));
    else if (kind === 'hardlink') await link(path, join(base, 'alias'));
    else if (kind === 'junction') {
      const old = join(base, 'old');
      await rename(slot, old);
      await symlink(
        old,
        slot,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } else if (kind === 'utf8') await writeFile(path, Buffer.from([255]));
    else
      await writeFile(
        join(
          dir,
          kind === 'first' ? '000001' : kind === 'last' ? '000003' : '000002',
          'record.json',
        ),
        '{',
      );
    await expect(journal.verify(c)).rejects.toThrow();
    if (kind === 'tail')
      expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
        'submission-uncertain',
      );
    else await expect(journal.find(f.p.hash)).rejects.toThrow();
  }
}, 30000);

it('rejects conflicting inclusion time, acknowledgement rollback and implausible timestamp encodings', async () => {
  const f = fixture(),
    { services, journal } = setup(f, 'loss');
  expect((await submitCreation(f.input, f.approval, services)).exit).toBe(3);
  for (const patch of [
    { createdAt: now - 1 },
    { oldestLedger: 100, oldestLedgerCloseTime: String(now) },
    { latestLedger: 102 },
    { latestLedgerCloseTime: '99999999999' },
    { latestLedgerCloseTime: now + 6 },
    { status: 'FAILED' },
  ]) {
    const rpc = lifecycleTransport(async (req) =>
      JSON.stringify({
        id: req.id,
        jsonrpc: '2.0',
        result:
          req.method === 'sendTransaction'
            ? response(f, 'PENDING')
            : { ...response(f, 'SUCCESS'), ...patch },
      }),
    );
    await rpc.send(f.input.signed, f.p.hash, new AbortController().signal);
    expect(
      (
        await reconcileCreation(f.p.hash, {
          ...services,
          history: rpc.history,
          destination: async () => ({ state: 'absent', ledger: 100 }),
        })
      ).exit,
    ).toBe(3);
  }
  expect((await journal.latest(f.sourceAddress))?.record.state).toBe(
    'submission-uncertain',
  );
});

it('enforces the final clock at body dispatch and fails closed on corrupt or stalled streams', async () => {
  const f = fixture(),
    { services } = setup(f);
  let writes = 0;
  const expired = creationGateway(() => {
    const req = Object.assign(new EventEmitter(), {
      destroy() {},
      end() {
        writes++;
      },
    });
    handshake(req, () => vi.setSystemTime(f.p.maxTime * 1000));
    return req as never;
  });
  expect(
    (
      await submitCreation(f.input, f.approval, {
        ...services,
        dispatch: expired.dispatch,
      })
    ).exit,
  ).toBe(3);
  expect(writes).toBe(0);
  for (const mode of ['overflow', 'utf8', 'duplicate', 'stall']) {
    const controller = new AbortController();
    const gateway = creationGateway((method, _url, options, receive) => {
      expect(method).toBe('getTransaction');
      expect(options.rejectUnauthorized).toBe(true);
      return Object.assign(new EventEmitter(), {
        destroy() {},
        end() {
          const res = Object.assign(new EventEmitter(), {
            complete: true,
            statusCode: 200,
            destroy() {},
          });
          receive(res as never);
          if (mode === 'stall') {
            controller.abort();
            return;
          }
          const data = Buffer.from(
            JSON.stringify({
              id: 1,
              jsonrpc: '2.0',
              result: response(f, 'SUCCESS'),
            }),
          );
          if (mode === 'overflow') res.emit('data', Buffer.alloc(524288, 32));
          if (mode === 'utf8') res.emit('data', Buffer.from([255]));
          res.emit(
            'data',
            mode === 'duplicate'
              ? Buffer.from('{"id":1,' + data.toString().slice(1))
              : data,
          );
          res.emit('end');
        },
      }) as never;
    });
    await expect(
      gateway.history(f.p.hash, f.record.signedDigest, 100, controller.signal),
    ).rejects.toThrow();
  }
});

it('serializes competing compiled reconciliation and replay processes at terminal publication', async () => {
  const f = fixture(),
    { run, race, execute, reconcile } = await compiled(f);
  expect(run(execute, 'ambiguous').code).toBe(3);
  const [a, b, c] = await Promise.all([
    race(reconcile, 'restart'),
    race(reconcile, 'restart'),
    race(execute, 'preview'),
  ]);
  expect([a, b]).toContain(0);
  expect([a, b].every((status) => status === 0 || status === 3)).toBe(true);
  expect(c).toBe(2);
  const saved = await setup(f).journal.find(f.p.hash);
  expect(saved?.record.state).toBe('confirmed-success');
  const names = await readdir(
    join(cwd, '.revive', 'transactions', 'testnet-' + f.sourceAddress),
  );
  expect(names.filter((n) => /^\d+$/.test(n))).toHaveLength(4);
}, 40000);
it('detects file growth after opening a synthetic signing file and an unresolved journal record', async () => {
  const f = fixture(),
    { run, execute, reconcile } = await compiled(f);
  expect(run(execute, 'grow-artifact').code).toBe(1);
  expect(await setup(f).journal.latest(f.sourceAddress)).toBeUndefined();
  await writeFile(
    join(cwd, '.stellar-transactions', 'demo.signed.xdr'),
    f.input.signed,
  );
  expect(run(execute, 'ambiguous').code).toBe(3);
  expect(run(reconcile, 'grow-record').code).toBe(3);
  await expect(setup(f).journal.find(f.p.hash)).rejects.toThrow();
}, 30000);
it('only admits a higher sequence racing reconciliation after the terminal slot exists', async () => {
  const f = fixture(),
    first = await compiled(f);
  expect(first.run(first.execute, 'ambiguous').code).toBe(3);
  vi.setSystemTime((now + 501) * 1000);
  const higher = fixture('second', 'payer', 7, f.record.sequence, now + 501);
  const second = await compiled(higher);
  const [confirmed, next] = await Promise.all([
    first.race(first.reconcile, 'restart'),
    second.race(second.execute, 'higher'),
  ]);
  expect(confirmed).toBe(0);
  expect([2, 3]).toContain(next);
  const journal = setup(f).journal;
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'confirmed-success',
  );
  expect((await journal.latest(f.sourceAddress))?.record.hash).toBe(
    next === 2 ? f.p.hash : higher.p.hash,
  );
}, 40000);
// Exercise the real paired reader with scripted RPC responses. The write
// boundary remains the synthetic transport in setup().
function observations(
  f: Fixture,
  services: CreationServices,
  steps: [number, number][],
  badParent = false,
) {
  const gateway = creationGateway(() => {
    throw new Error('Disabled');
  });
  const methods: string[] = [];
  let round = -1;
  const headers = new Map<number, ReturnType<typeof ledgerFixture>['latest']>();
  function build(ledger: number) {
    const parent = headers.get(ledger - 1);
    const { latest, source } = ledgerFixture(
      f,
      ledger,
      parent && !badParent ? Buffer.from(parent.id, 'hex') : new Uint8Array(32),
    );
    headers.set(ledger, latest);
    return { latest, source };
  }
  vi.stubGlobal('fetch', async (_: string, opts: RequestInit) => {
    const req = JSON.parse(String(opts.body));
    methods.push(req.method);
    if (req.method === 'getNetwork') round++;
    const step = steps[round];
    if (!step) throw new Error('Unexpected read');
    const [batch, header] = step;
    const { latest, source } = build(header);
    if (req.method === 'getLedgerEntries' && req.params.keys.length !== 2)
      throw new Error();
    const result =
      req.method === 'getNetwork'
        ? { passphrase: Networks.TESTNET, protocolVersion: 30 }
        : req.method === 'getLedgerEntries'
          ? { latestLedger: batch, entries: [source] }
          : latest;
    return Response.json({ jsonrpc: '2.0', id: req.id, result });
  });
  services.observe = gateway.observe;
  services.observationFailure = gateway.observationFailure;
  return methods;
}

it('discards a split final batch and rechecks Testnet and both keys before exactly one durable dispatch', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f, 'PENDING', 'later-success');
  const methods = observations(f, services, [
    [100, 100],
    [100, 101],
    [101, 101],
  ]);
  const dispatch = services.dispatch;
  let state;
  services.dispatch = async (...args) => {
    state = (await journal.find(f.p.hash))?.record;
    return dispatch(...args);
  };
  const result = await submitCreation(f.input, f.approval, services);
  expect(methods).toEqual(
    Array(3).fill(['getNetwork', 'getLedgerEntries', 'getLatestLedger']).flat(),
  );
  expect(state).toMatchObject({
    state: 'submission-uncertain',
    observedLedger: 101,
  });
  expect(calls.filter((x) => x === 'sendTransaction')).toHaveLength(1);
  expect(result).toMatchObject({ requests: 1, state: 'confirmed-success' });
});
it('shares two additional reads across both inspections and records exhaustion without dispatch', async () => {
  const f = fixture(),
    { services, calls, journal } = setup(f);
  vi.setSystemTime((now + 4) * 1000);
  const methods = observations(f, services, [
    [100, 101],
    [101, 101],
    [101, 102],
    [102, 103],
    [103, 103],
  ]);
  const result = await submitCreation(f.input, f.approval, services);
  const diagnostic = { stage: 'final-inspection', reason: 'ledger-transition' };
  expect(result).toMatchObject({ ...diagnostic, exit: 2, requests: 0 });
  expect(methods).toHaveLength(12);
  expect(calls).toEqual([]);
  expect((await journal.find(f.p.hash))?.record).toMatchObject({
    state: 'blocked',
    version: 2,
    diagnostic,
  });
  expect(await reconcileCreation(f.p.hash, services)).toMatchObject({
    ...diagnostic,
    exit: 3,
    requests: 0,
  });
});
it('rejects regression after a discarded read, header jumps and incorrect linkage without another read', async () => {
  for (const [steps, reason, badParent] of [
    [
      [
        [100, 101],
        [100, 100],
      ],
      'ledger-regression',
      false,
    ],
    [[[100, 99]], 'ledger-regression', false],
    [[[100, 102]], 'header-integrity', false],
    [
      [
        [100, 100],
        [100, 101],
      ],
      'header-integrity',
      true,
    ],
  ] as [[number, number][], string, boolean][]) {
    const f = fixture(),
      { services, calls } = setup(f);
    const methods = observations(f, services, steps, badParent);
    expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
      reason,
      exit: 2,
      requests: 0,
    });
    expect(methods).toHaveLength(steps.length * 3);
    expect(calls).toEqual([]);
  }
});
it('accepts linked consecutive coherent ledgers without extra reads', async () => {
  const f = fixture(),
    { services, calls } = setup(f, 'DUPLICATE', 'FAILED');
  const methods = observations(f, services, [
    [100, 100],
    [101, 101],
  ]);
  await submitCreation(f.input, f.approval, services);
  expect(methods).toHaveLength(6);
  expect(calls.filter((x) => x === 'sendTransaction')).toHaveLength(1);
});
it('bounds the entire acquisition even when the second read ignores cancellation', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  const f = fixture(),
    { services, calls } = setup(f);
  observations(f, services, [[100, 101]]);
  const observe = services.observe;
  let n = 0;
  let started!: () => void;
  const wait = new Promise<void>((resolve) => {
    started = resolve;
  });
  services.observe = async (...args) => {
    if (++n === 1) {
      await vi.advanceTimersByTimeAsync(15000);
      return observe(...args);
    }
    started();
    return new Promise(() => {});
  };
  const result = submitCreation(f.input, f.approval, services);
  await wait;
  await vi.advanceTimersByTimeAsync(9001);
  expect(await result).toMatchObject({ reason: 'rpc-timeout', exit: 2 });
  expect(n).toBe(2);
  expect(calls).toEqual([]);
});
it('distinguishes identity, transport, timeout and response errors without reacquiring or leaking details', async () => {
  const f = fixture(),
    { services, calls } = setup(f);
  const gateway = creationGateway(() => {
    throw new Error();
  });
  services.observe = gateway.observe;
  services.observationFailure = gateway.observationFailure;
  for (const reason of [
    'network-identity-mismatch',
    'rpc-timeout',
    'rpc-unavailable',
    'invalid-rpc-response',
  ]) {
    const read = vi.fn(async (_: string, opts: RequestInit) => {
      if (reason === 'rpc-timeout')
        throw new DOMException('secret-body', 'TimeoutError');
      if (reason === 'rpc-unavailable') throw new Error('secret-body');
      return Response.json({
        jsonrpc: '2.0',
        id: JSON.parse(String(opts.body)).id,
        result:
          reason === 'invalid-rpc-response'
            ? { unexpected: 'secret-body' }
            : { passphrase: 'wrong-network' },
      });
    });
    vi.stubGlobal('fetch', read);
    const result = await submitCreation(f.input, f.approval, services);
    expect(result).toMatchObject({
      stage: 'initial-inspection',
      reason,
      exit: 2,
    });
    expect(JSON.stringify(result)).not.toContain('secret-body');
    expect(read).toHaveBeenCalledTimes(1);
  }
  expect(calls).toEqual([]);
});
it('keeps expiry during final acquisition distinct from a fabricated transition or an RPC exception', async () => {
  for (const expired of [true, false]) {
    const f = fixture(),
      { services, pair, calls } = setup(f);
    services.journal = transactionJournal(join(cwd, String(expired)));
    let n = 0;
    services.observe = async () => {
      if (++n === 1) return pair;
      if (expired) {
        vi.setSystemTime(f.p.maxTime * 1000);
        return pair;
      }
      throw Object.assign(new Error('secret-body'), {
        reason: 'ledger-transition',
        advanced: pair,
      });
    };
    const reason = expired ? 'authorization-expired' : 'internal-validation';
    const result = await submitCreation(f.input, f.approval, services);
    expect(result).toMatchObject({
      stage: 'final-inspection',
      reason,
      requests: 0,
      exit: 2,
    });
    const record = (await services.journal.find(f.p.hash))!.record;
    expect(record).toMatchObject({
      version: 2,
      state: 'blocked',
      diagnostic: { reason },
    });
    expect(encodeRecord(record) + JSON.stringify(result)).not.toContain(
      'secret-body',
    );
    expect(encodeRecord(record)).not.toContain(f.input.signed);
    expect(() =>
      encodeRecord({
        ...record,
        diagnostic: { stage: 'final-inspection', reason: 'secret-body' },
      } as unknown as typeof record),
    ).toThrow();
    expect(n).toBe(2);
    expect(calls).toEqual([]);
    vi.setSystemTime(now * 1000);
  }
});
it('reads a canonical v1 block with unknown cause and leaves its checksum and lock intact', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f);
  const claim = await journal.append(undefined, f.record);
  const blocked = transition(claim.record, 'blocked');
  const before = encodeRecord(blocked);
  await journal.append(claim, blocked);
  expect(await reconcileCreation(f.p.hash, services)).toMatchObject({
    exit: 3,
    state: 'blocked',
    stage: 'historical',
    reason: 'unknown-historical-cause',
  });
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    exit: 2,
    state: 'source-reserved',
    reason: 'unknown-historical-cause',
  });
  expect(encodeRecord((await journal.latest(f.sourceAddress))!.record)).toBe(
    before,
  );
  expect(calls).toEqual([]);
});
it('returns the same bounded failure in compiled execution and restart JSON', async () => {
  const f = fixture(),
    { run, execute, reconcile } = await compiled(f);
  const diagnostic = {
    stage: 'final-inspection',
    reason: 'source-sequence',
    requests: 0,
  };
  expect(run(execute, 'sequence')).toMatchObject({
    code: 2,
    report: { state: 'safety-block', ...diagnostic },
  });
  expect(run(reconcile, 'restart')).toMatchObject({
    code: 3,
    report: { state: 'blocked', ...diagnostic },
  });
}, 60000);
it('stops at changed authorization, unavailable destination or unaffordable reserve after a split', async () => {
  for (const reason of [
    'source-authorization',
    'balance-reserve',
    'destination-unknown',
    'source-freshness',
  ]) {
    const f = fixture(),
      { services, calls } = setup(f);
    const methods = observations(f, services, [
      [100, 101],
      [101, 101],
    ]);
    const read = services.observe;
    services.observe = async (...args) => {
      const pair = await read(...args);
      if (reason === 'destination-unknown') pair.destination.state = 'unknown';
      else
        Object.assign(
          pair.source as object,
          reason === 'source-authorization'
            ? { medium: 2 }
            : reason === 'source-freshness'
              ? { closeTime: now - 31 }
              : { baseReserveStroops: '99000000000' },
        );
      return pair;
    };
    expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
      exit: 2,
      requests: 0,
      reason,
    });
    expect(methods).toHaveLength(6);
    expect(calls).toEqual([]);
  }
});
it('preserves the primary cause and reports unconfirmed diagnostic publication without unlocking', async () => {
  const f = fixture(),
    { services, journal, pair, calls } = setup(f);
  services.journal = {
    ...journal,
    append: async (prior, record) => {
      if (record.state === 'blocked') throw new Error('private disk details');
      return journal.append(prior, record);
    },
  };
  let n = 0;
  services.observe = async () =>
    ++n === 1 ? pair : { ...pair, source: { ...f.e, medium: 2 } };
  const report = await submitCreation(f.input, f.approval, services);
  expect(report).toMatchObject({
    stage: 'final-inspection',
    reason: 'source-authorization',
    diagnosticPublication: 'unconfirmed',
    requests: 0,
    exit: 2,
  });
  expect(JSON.stringify(report)).not.toContain('private disk details');
  expect((await journal.find(f.p.hash))?.record.state).toBe('reserved');
  expect(calls).toEqual([]);
});
it('does not append a block over an uncertainty record when publication acknowledgement is lost', async () => {
  const f = fixture(),
    { services, journal, calls } = setup(f);
  services.journal = {
    ...journal,
    append: async (prior, record) => {
      const snapshot = await journal.append(prior, record);
      if (record.state === 'submission-uncertain')
        throw new Error('after publication');
      return snapshot;
    },
  };
  expect(await submitCreation(f.input, f.approval, services)).toMatchObject({
    stage: 'uncertainty',
    reason: 'journal-publication',
    exit: 2,
    requests: 0,
    diagnosticPublication: 'unconfirmed',
  });
  expect((await journal.find(f.p.hash))?.record.state).toBe(
    'submission-uncertain',
  );
  expect(calls).toEqual([]);
});

it('keeps the source reserved after losing the initial publication acknowledgement', async () => {
  const f = fixture();
  const { services, journal, calls } = setup(f);
  const append = vi.fn(async (...args: Parameters<Journal['append']>) => {
    await journal.append(...args);
    throw new Error('initial acknowledgement lost');
  });
  services.journal = { ...journal, append };
  const report = await submitCreation(f.input, f.approval, services);
  expect(report).toMatchObject({
    state: 'safety-block',
    stage: 'reservation',
    reason: 'journal-publication',
    exit: 2,
    requests: 0,
    hash: f.p.hash,
  });
  expect(append).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);

  // A new journal instance must see the claim even across projects and aliases.
  const other = fixture('second-project', 'operator');
  const restart = setup(other);
  const saved = await restart.journal.find(f.p.hash);
  expect(saved?.record).toMatchObject({ state: 'reserved', hash: f.p.hash });
  expect(await reconcileCreation(f.p.hash, restart.services)).toMatchObject({
    state: 'reserved',
    attemptId: saved?.record.id,
    requests: 0,
    exit: 3,
  });
  expect(
    await submitCreation(other.input, other.approval, restart.services),
  ).toMatchObject({
    state: 'source-reserved',
    requests: 0,
    exit: 2,
  });
  expect(await restart.journal.latest(f.sourceAddress)).toEqual(saved);
  expect(restart.calls).toEqual([]);
});
