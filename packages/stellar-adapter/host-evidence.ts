// Test only. The host returns no RPC envelope. Never infer Core metadata here.
import { readFile, stat } from 'node:fs/promises';
import { expect } from 'vitest';
import { Address, nativeToScVal, xdr as x } from '@stellar/stellar-sdk';
import { paymentDigest } from '../deployment-policy.mjs';
import {
  encode,
  sha,
  source,
  intent,
  type HostInput,
} from './deployment-fixtures.js';

interface Change {
  key: string;
  readOnly: boolean;
  old: number;
  new: number;
  keyHash: string;
  after: string | null;
}
export interface Sample {
  function: string;
  ledger: number;
  result: string;
  auth: string[];
  diagnostics: string[];
  events: string[];
  changes: Change[];
  restored: number[];
  transactionData: string;
  fee: string;
  instructions: number;
  memory: number;
}
type Observation = Sample & { input: HostInput };
type Pair = { record: Observation; enforce: Observation };
export interface Failure {
  error: string;
  diagnostics: string[];
  modified: number;
  events: number;
  hasData: boolean;
  instructions: number;
}
const invalid = x.ScErrorCode.scecInvalidAction;
const authError = x.ScError.sceAuth(invalid);
const contextError = x.ScError.sceContext(invalid);
const errors: Record<string, [x.ScError, x.ScError?]> = {
  malformed: [x.ScError.sceWasmVm(invalid)],
  exhausted: [x.ScError.sceBudget(x.ScErrorCode.scecExceededLimit)],
  zero: [contextError, x.ScError.sceContract(2)],
  missing: [authError],
  changedArguments: [authError],
  unsignedAddress: [
    authError,
    x.ScError.sceValue(x.ScErrorCode.scecUnexpectedType),
  ],
  truncated: [contextError, authError],
  duplicate: [x.ScError.sceStorage(x.ScErrorCode.scecExistingValue)],
};

export function checkFailures(failures: Record<string, Failure>) {
  expect(Object.keys(failures).sort()).toEqual(Object.keys(errors).sort());
  for (const [name, [outer, inner]] of Object.entries(errors)) {
    const f = failures[name];
    if (!f) throw Error('Missing failure ' + name);
    expect(f.error, name).toBe(encode(outer));
    expect(f.modified).toBe(0);
    expect(f.events).toBe(0);
    expect(f.hasData).toBe(false);
    expect(Number.isSafeInteger(f.instructions)).toBe(true);
    expect(f.instructions).toBeGreaterThan(name === 'exhausted' ? 1 : 0);
    expect(Array.isArray(f.diagnostics)).toBe(true);
    const causes: string[][] = [];
    for (const raw of f.diagnostics) {
      const d = x.DiagnosticEvent.fromXdr(raw, 'base64');
      expect(encode(d)).toBe(raw);
      const body = d.event.body.value;
      if (
        d.event.type !== x.ContractEventType.diagnostic ||
        body.topics.length !== 2 ||
        !body.topics[0] ||
        encode(body.topics[0]) !== encode(x.ScVal.scvSymbol('error')) ||
        !body.topics[1] ||
        encode(body.topics[1]) !== encode(x.ScVal.scvError(outer))
      )
        continue;
      const args = body.data.type === 'scvVec' ? body.data.vec : undefined;
      if (args?.[0]?.type === 'scvString')
        causes.push(args.slice(1).map(encode));
    }
    const wanted = [];
    if (outer.type === 'sceAuth')
      wanted.push(encode(new Address(source).toScVal()));
    if (inner) wanted.push(encode(x.ScVal.scvError(inner)));
    if (wanted.length) expect(causes, name).toEqual([wanted]);
  }
}
type Report = {
  duplicateAuthAccepted: boolean;
  protocol: number;
  digest: string;
  upload: Pair;
  create: Pair;
  getters: string[];
  failures: Record<string, Failure>;
};

export function bridge(s: Sample) {
  expect(Object.keys(s).sort()).toEqual([
    'auth',
    'changes',
    'diagnostics',
    'events',
    'fee',
    'function',
    'instructions',
    'ledger',
    'memory',
    'restored',
    'result',
    'transactionData',
  ]);
  expect(s.events).toEqual([]);
  expect(s.restored).toEqual([]);
  expect(s.memory).toBeGreaterThan(0);
  expect(Array.isArray(s.auth) && Array.isArray(s.diagnostics)).toBe(true);
  const data = x.SorobanTransactionData.fromXdr(s.transactionData, 'base64');
  expect(encode(data)).toBe(s.transactionData);
  expect(data.resourceFee.toString()).toBe(s.fee);
  expect(data.resources.instructions).toBe(s.instructions);
  const fp = data.resources.footprint;
  const reads: string[] = [];
  const writes = [];
  for (const c of s.changes) {
    expect(Object.keys(c).sort()).toEqual([
      'after',
      'key',
      'keyHash',
      'new',
      'old',
      'readOnly',
    ]);
    expect(c.keyHash).toBe(
      sha(Buffer.from(c.key, 'base64')).toString('base64'),
    );
    expect(c.new).toBe(100099);
    if (c.readOnly === true) {
      expect(c.old).toBe(c.new);
      expect(c.after).toBeNull();
      reads.push(c.key);
    } else {
      expect(c.readOnly).toBe(false);
      expect(c.old).toBe(0);
      if (!c.after) throw Error('Missing host write');
      writes.push({
        type: 'created',
        key: c.key,
        before: null,
        after: c.after,
      });
    }
  }
  expect(reads).toEqual(fp.readOnly.map(encode));
  expect(writes.map((w) => w.key)).toEqual(fp.readWrite.map(encode));
  expect(writes).toHaveLength(1);
  return {
    latestLedger: s.ledger,
    transactionData: s.transactionData,
    minResourceFee: s.fee,
    results: [{ auth: s.auth, xdr: s.result }],
    events: s.diagnostics,
    stateChanges: writes,
  };
}

export async function readHost(
  protocol: number,
  operation: 'upload' | 'create',
) {
  const run = process.env.SR_HOST_RUN;
  if (!run || !/^run-[a-zA-Z0-9]{6}$/.test(run))
    throw Error('Missing current host run');
  const path = `.tmp/soroban-interop/${run}/p${protocol}.json`;
  expect((await stat(path)).size).toBeLessThanOrEqual(262145);
  const r: Report = JSON.parse(await readFile(path, 'utf8'));
  expect(r.protocol).toBe(protocol);
  expect(r.digest).toBe(paymentDigest);
  expect(r.getters).toEqual(
    [
      new Address(source).toScVal(),
      nativeToScVal(BigInt(intent.amount), { type: 'i128' }),
      x.ScVal.scvU64(0n),
    ].map(encode),
  );
  expect(typeof r.duplicateAuthAccepted).toBe('boolean');
  checkFailures(r.failures);
  const wrap = ({ input, ...sample }: Observation) => ({
    input,
    reply: bridge(sample),
    fn: sample.function,
  });
  const code = wrap(r.upload.enforce).reply.stateChanges[0];
  if (!code) throw Error('Missing uploaded code');
  const entry = x.LedgerEntry.fromXdr(code.after, 'base64');
  expect(entry.data.type).toBe('contractCode');
  const codeData = encode(entry.data);
  const { record, enforce } = r[operation];
  expect(enforce.auth).toEqual(record.auth);
  expect(enforce.result).toBe(record.result);
  expect(enforce.changes).toEqual(record.changes);
  const shared = { codeData, recordedData: record.transactionData };
  return {
    record: { ...wrap(record), ...shared },
    enforce: { ...wrap(enforce), ...shared },
    stable: record.transactionData === enforce.transactionData,
  };
}
