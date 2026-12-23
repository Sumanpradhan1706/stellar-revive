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
const names = [
  'defaultAdjustment',
  'defaultEnforce',
  'repeatEnforce',
  'independentEnforce',
  'nextLedger',
  'nextEnforce',
  'doubleInstructionPrice',
  'doubleEnforce',
] as const;
type Pair = {
  sensitivity: Record<(typeof names)[number], Experiment> & {
    operation: string;
  };
  record: Observation;
  enforce: Observation;
};
export interface Failure {
  cpuLimit?: number;
  shadowLimit?: number;
  memory?: number;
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
  oneUnitControl: Failure;
  duplicateAuthAccepted: boolean;
  protocol: number;
  digest: string;
  upload: Pair;
  create: Pair;
  getters: string[];
  failures: Record<string, Failure>;
};

// Shadow failure alone cannot establish ordinary CPU exhaustion.
export function checkBudget(f: Failure, control: Failure) {
  for (const [sample, limit] of [
    [f, 4336],
    [control, 1],
  ] as const) {
    expect(sample).toMatchObject({
      cpuLimit: limit,
      shadowLimit: 10 * limit,
      error: encode(x.ScError.sceBudget(x.ScErrorCode.scecExceededLimit)),
      modified: 0,
      events: 0,
      hasData: false,
    });
    expect(
      Number.isSafeInteger(sample.instructions) && sample.instructions >= 0,
    ).toBe(true);
    expect(
      Number.isSafeInteger(sample.memory) && (sample.memory ?? -1) >= 0,
    ).toBe(true);
    expect(Array.isArray(sample.diagnostics)).toBe(true);
  }
  expect(f.instructions).toBeGreaterThan(4336);
}

function resources(raw: string) {
  const tx = x.SorobanTransactionData.fromXdr(raw, 'base64');
  expect(encode(tx)).toBe(raw);
  expect(tx.ext.type).toBe('v0');
  expect(Object.keys(tx).sort()).toEqual(['ext', 'resourceFee', 'resources']);
  expect(Object.keys(tx.resources).sort()).toEqual([
    'diskReadBytes',
    'footprint',
    'instructions',
    'writeBytes',
  ]);
  const { footprint, instructions, diskReadBytes, writeBytes } = tx.resources;
  return {
    ext: encode(tx.ext),
    footprint: encode(footprint),
    instructions,
    diskReadBytes,
    writeBytes,
    fee: tx.resourceFee.toString(),
  };
}

export function differences(left: string, right: string) {
  const a = resources(left),
    b = resources(right);
  const fields = (Object.keys(a) as (keyof typeof a)[]).filter(
    (k) => a[k] !== b[k],
  );
  expect(fields.length === 0).toBe(left === right);
  return fields;
}

type Reading = Pick<
  Sample,
  'transactionData' | 'instructions' | 'memory' | 'auth'
>;
export function checkRepeat(a: Reading, b: Reading) {
  expect(differences(a.transactionData, b.transactionData)).toEqual([]);
  expect(b.auth).toEqual(a.auth);
  expect(b.instructions).toBe(a.instructions);
  expect(b.memory).toBe(a.memory);
}

interface Experiment {
  mode: string;
  ledger: number;
  timestamp: number;
  instructionPrice: number;
  estimatedInstructions: number;
  estimatedFee: string;
  result: string;
  transactionData: string;
  measuredInstructions: number;
  measuredMemory: number;
  auth: string[];
  events: string[];
  diagnostics: string[];
  writes: unknown[];
}
export function checkMatrix({ record, enforce, sensitivity: m }: Pair) {
  expect(enforce.input.auth).toEqual(record.auth);
  expect(enforce.function).toBe(record.function);
  const op = x.InvokeHostFunctionOp.fromXdr(m.operation, 'base64');
  expect(encode(op)).toBe(m.operation);
  expect(encode(op.hostFunction)).toBe(record.function);
  expect(op.auth.map(encode)).toEqual(record.auth);
  expect(Object.keys(m).sort()).toEqual([...names, 'operation'].sort());
  for (const name of names) {
    const row = m[name];
    if (!row) throw Error('Missing experiment ' + name);
    const base = name.endsWith('Enforce') ? enforce : record;
    const next = name.startsWith('next');
    const adjusted = name.startsWith('default');
    const price = name.startsWith('double');
    const data = resources(row.transactionData);
    expect(row).toMatchObject({
      mode: base.input.mode,
      ledger: next ? 101 : 100,
      timestamp: next ? 1004 : 999,
      instructionPrice: price ? 20 : 10,
      estimatedInstructions: data.instructions,
      estimatedFee: data.fee,
      result: base.result,
    });
    expect(row.auth).toEqual(base.auth);
    expect(row.events).toEqual(base.events);
    const diff = differences(base.transactionData, row.transactionData);
    expect(diff.filter((k) => k !== 'instructions' && k !== 'fee')).toEqual([]);
    if (!adjusted) expect(row.measuredInstructions).toBe(data.instructions);
    if (!next) {
      expect(row.measuredInstructions).toBe(base.instructions);
      expect(row.measuredMemory).toBe(base.memory);
      expect(row.diagnostics).toEqual(base.diagnostics);
      expect(row.writes).toEqual(
        base.changes
          .filter((c) => !c.readOnly)
          .map((c) => ({ before: null, after: c.after })),
      );
      if (adjusted)
        expect(data.instructions).toBe(
          Math.max(
            base.instructions + 50000,
            Math.floor(base.instructions * 1.04),
          ),
        );
      else if (price) expect(diff).toEqual(['fee']);
      else
        checkRepeat(base, {
          transactionData: row.transactionData,
          instructions: row.measuredInstructions,
          memory: row.measuredMemory,
          auth: row.auth,
        });
    }
  }
  expect(m.repeatEnforce).toEqual(m.independentEnforce);
}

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
  resources(s.transactionData);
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
  const bytes = await readFile(path);
  const historical = process.env.SR_R1_REPLAY === '1';
  if (historical) expect(protocol).toBe(27);
  expect(sha(bytes).toString('hex')).toBe(
    historical
      ? '05754a5f43ff8de88c8f5df136951022f0f604ea7b565efcd592f79bd8bb2972'
      : process.env.SR_HOST_SHA256,
  );
  const r: Report = JSON.parse(bytes.toString('utf8'));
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
  if (!historical) {
    const exhausted = r.failures.exhausted;
    if (!exhausted) throw Error('Missing exhaustion');
    checkBudget(exhausted, r.oneUnitControl);
    checkMatrix(r[operation]);
  }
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
    stable:
      differences(record.transactionData, enforce.transactionData).length === 0,
  };
}
