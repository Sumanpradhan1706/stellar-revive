import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { accountInspector } from './src/index.js';
import { syntheticCursor } from '../core/src/recovery-session.js';
import {
  beginRecovery,
  verifyRecovery,
  assessEnvironment,
  captureCheckpoint,
  parseCheckpoint,
  compareCheckpoints,
  recoveryPlan,
  MAX_CHECKPOINT_BYTES,
  type AccountInspector,
  type Checkpoint,
  type Blueprint,
} from '../core/src/index.js';

const key = (n: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const address = StrKey.encodeContract(Buffer.alloc(32, 9));
const hash = '1'.repeat(64);
const value = '9007199254740993';
const blueprint: Blueprint = {
  version: 1,
  project: 'example',
  network: 'testnet',
  accounts: [{ name: 'issuer' }, { name: 'buyer' }],
  assets: [{ name: 'coin', issuer: 'issuer', code: 'USD' }],
  trustlines: [{ account: 'buyer', asset: 'coin' }],
  contracts: [
    {
      name: 'store',
      wasm: 'store.wasm',
      deployer: 'issuer',
      dependsOn: ['trustline:buyer:coin'],
    },
  ],
};
interface Options {
  ledger?: number;
  issuer?: string;
  balance?: string;
  sequence?: string;
  missing?: string;
  unavailable?: boolean;
  code?: string;
  unsupported?: boolean;
  plan?: Blueprint;
  overrides?: Partial<AccountInspector>;
}
async function snapshot(o: Options = {}) {
  const ledger = o.ledger ?? 12,
    issuer = o.issuer ?? key(2),
    plan = o.plan ?? blueprint;
  const bindings = JSON.stringify({
    version: 1,
    project: plan.project,
    network: 'testnet',
    accounts: { buyer: key(1), issuer },
    contracts: { store: address },
  });
  const entry = {
    ledger,
    modified: 10,
    hash: o.code ?? hash,
    liveUntilLedgerSeq: ledger + 3,
  };
  const reader: AccountInspector & { sequences: Map<string, string> } = {
    valid: accountInspector.valid,
    validContract: accountInspector.validContract,
    sequences: new Map([[key(1), o.sequence ?? value]]),
    lookup: async (_, addresses) =>
      new Map(
        addresses.map(
          (a) =>
            [
              a,
              a === o.missing
                ? { state: 'absent', ledger }
                : {
                    state: 'present',
                    ledger,
                    balanceStroops: a === key(1) ? (o.balance ?? value) : '0',
                  },
            ] as const,
        ),
      ),
    trustlines: async (_, queries) =>
      new Map(
        queries.map(
          (q) =>
            [
              q.id,
              o.missing === 'line'
                ? { ...q, state: 'absent', ledger }
                : {
                    ...q,
                    state: 'present',
                    ledger,
                    flags: 1,
                    balance: '1',
                    limit: value,
                    buyingLiabilities: '0',
                    sellingLiabilities: '0',
                    lastModifiedLedgerSeq: 10,
                    sponsorship: 'unavailable',
                  },
            ] as const,
        ),
      ),
    contract: async () =>
      o.unsupported
        ? {
            kind: 'unsupported',
            address,
            executable: 'contractExecutableStellarAsset',
            instance: { ledger, modified: 10, liveUntilLedgerSeq: null },
          }
        : o.missing === 'code'
          ? {
              kind: 'missing-code',
              address,
              instance: entry,
              codeLedger: ledger,
            }
          : o.missing === 'instance'
            ? { kind: 'missing-instance', address, ledger }
            : { kind: 'wasm', address, instance: entry, code: entry },
    ...o.overrides,
  };
  return captureCheckpoint(
    plan,
    bindings,
    reader,
    async () => {
      if (o.unavailable) throw Error('private-path');
      return hash;
    },
    () => new Date(0),
  );
}
const parse = (text: string) => parseCheckpoint(text, accountInspector);

describe('SR009 post verification', () => {
  it('distinguishes an existing unauthorized line from issuer approval and blocks the contract', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: 'line' });
    const c = await snapshot({
      ledger: 14,
      overrides: {
        trustlines: async (_, qs) =>
          new Map(
            qs.map((q) => [
              q.id,
              {
                ...q,
                state: 'present' as const,
                ledger: 14,
                flags: 0,
                balance: '0',
                limit: '10',
                buyingLiabilities: '0',
                sellingLiabilities: '0',
                lastModifiedLedgerSeq: 14,
                sponsorship: 'unavailable' as const,
              },
            ]),
          ),
      },
    });
    const r = verifyRecovery(beginRecovery(a, b), c);
    expect(r.resources.find((x) => x.type === 'trustline')?.result).toBe(
      'requires-review',
    );
    expect(r.resources.find((x) => x.type === 'contract')?.blockedBy).toContain(
      'trustline:buyer:coin',
    );
    expect(r.exitCode).toBe(2);
  });
  it('rejects a changed identity during a pending effect', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: key(2) }),
      cursor = syntheticCursor(a, b);
    while (cursor.next()?.state === 'no-action')
      cursor.advance(cursor.next()!, 'observe', b);
    expect(cursor.next()?.state).toBe('pending');
    const other = await snapshot({ ledger: 14, issuer: key(4) });
    expect(() => cursor.advance(cursor.next()!, 'simulate', other)).toThrow();
  });
});
describe('SR009 lifecycle', () => {
  it('rejects unregistered roots in all positions and fabricated sessions', async () => {
    const a = await snapshot(),
      session = beginRecovery(a, a);
    for (const copy of [
      { ...a },
      structuredClone(a),
      JSON.parse(JSON.stringify(a)),
    ]) {
      expect(() => beginRecovery(copy, a)).toThrow();
      expect(() => beginRecovery(a, copy)).toThrow();
      expect(() => verifyRecovery(session, copy)).toThrow();
    }
    expect(() => verifyRecovery({ ...session }, a)).toThrow();
    expect(() =>
      verifyRecovery(JSON.parse(JSON.stringify(session)), a),
    ).toThrow();
  });
  it('binds the mode and checkpoint pair deterministically without mutable aliases', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: 'line' }),
      serialized = JSON.stringify(a);
    const s = beginRecovery(a, b);
    expect(s.id).toMatch(/^[a-f0-9]{64}$/);
    expect(s.id).toBe(beginRecovery(parse(serialized), b).id);
    expect(s.id).not.toBe(beginRecovery(a, a).id);
    expect(() => s.steps[0]!.dependencies.push('forged')).toThrow();
    expect(() => Object.assign(a.resources[0]!, { complete: false })).toThrow();
    const r = verifyRecovery(s, b);
    expect(() => Object.assign(r.resources[0]!, { review: false })).toThrow();
    expect(JSON.stringify(r)).toBe(JSON.stringify(verifyRecovery(s, b)));
    expect(JSON.stringify(a)).toBe(serialized);
    expect(JSON.stringify(r)).not.toContain(key(1));
  });
  it('rejects changes in plan or project, ledger regression and contradictory post evidence', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13 }),
      bad = await snapshot({ ledger: 13, balance: '1' });
    for (const plan of [
      { ...blueprint, project: 'other' },
      {
        ...blueprint,
        assets: [{ name: 'coin', issuer: 'issuer', code: 'EUR' }],
      },
    ]) {
      const alt = await snapshot({ plan });
      expect(() => beginRecovery(a, alt)).toThrow();
    }
    expect(() => verifyRecovery(beginRecovery(a, b), bad)).toThrow();
    expect(() => verifyRecovery(beginRecovery(a, b), a)).toThrow();
  });
  it('enforces ordered one-use tickets and rejects invented events and completion', async () => {
    const a = await snapshot(),
      cursor = syntheticCursor(a, a),
      first = cursor.next()!;
    expect(() => cursor.finish(a)).toThrow();
    expect(() => cursor.advance({ ...first }, 'observe', a)).toThrow();
    expect(() =>
      cursor.advance(first, 'verified-synthetic' as never, a),
    ).toThrow();
    expect(() => cursor.advance(first, 'simulate', a)).toThrow();
    cursor.advance(first, 'observe', a);
    expect(() => cursor.advance(first, 'observe', a)).toThrow();
    while (cursor.next()) cursor.advance(cursor.next()!, 'observe', a);
    expect(cursor.finish(a)).toMatchObject({
      exitCode: 0,
      simulation: 'verified-synthetic',
    });
    expect(() => cursor.finish(a)).toThrow();
  });
  it.each(['fail', 'interrupt'] as const)(
    'preserves %s even if later observations look healthy',
    async (event) => {
      const a = await snapshot(),
        b = await snapshot({ ledger: 13, missing: key(2) }),
        c = syntheticCursor(a, b);
      while (c.next()) {
        const t = c.next()!;
        if (t.state === 'pending')
          expect(() => c.advance(t, 'observe', b)).toThrow();
        c.advance(t, t.state === 'pending' ? event : 'observe', b);
      }
      const r = c.finish(await snapshot({ ledger: 14 }));
      expect(r.exitCode).toBe(2);
      expect(r.simulation).toBe(event === 'fail' ? 'failed' : 'interrupted');
      expect(r.resources.find((x) => x.type === 'contract')?.result).toBe(
        'blocked',
      );
    },
  );
  it('cannot claim a simulated effect while the account is still absent', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: key(1) }),
      c = syntheticCursor(a, b);
    while (c.next()) {
      const t = c.next()!;
      c.advance(t, t.state === 'pending' ? 'simulate' : 'observe', b);
    }
    expect(c.finish(b)).toMatchObject({ simulation: 'failed', exitCode: 2 });
  });
  it.each([
    ['code', 'review-wasm-upload'],
    ['instance', 'review-contract-creation'],
    ['line', 'review-trustline'],
  ])('separates missing %s from other actions', async (missing, action) => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing });
    const s = beginRecovery(a, b);
    expect(s.steps.some((x) => x.action === action)).toBe(true);
    expect(verifyRecovery(s, b).counts.failed).toBe(1);
  });
  it('distinguishes existence from exact monetary and sequence equivalence', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: key(1) }),
      c = await snapshot({ ledger: 14, balance: '2', sequence: '1' });
    const r = verifyRecovery(beginRecovery(a, b), c);
    expect(r).toMatchObject({
      objectivesMet: true,
      exitCode: 2,
      strictStatus: 'attention-required',
    });
    expect(r.resources.find((x) => x.id === 'account:buyer')?.post.reason).toBe(
      'balance-and-sequence-changed',
    );
  });
  it('keeps identical missing resources unverifiable', async () => {
    const b = await snapshot({ missing: 'line' });
    expect(
      verifyRecovery(beginRecovery(b, b), b).resources.find(
        (x) => x.type === 'trustline',
      )?.result,
    ).toBe('unverifiable');
  });
  it('reports unsupported executables and post-state regressions independently', async () => {
    const a = await snapshot(),
      s = beginRecovery(a, a);
    const r = verifyRecovery(
      s,
      await snapshot({ ledger: 13, unsupported: true }),
    );
    expect(r.resources.find((x) => x.type === 'contract')).toMatchObject({
      result: 'unsupported',
      newFinding: true,
    });
    expect(
      verifyRecovery(s, await snapshot({ ledger: 13, missing: 'code' }))
        .exitCode,
    ).toBe(2);
  });
  it('retains review for an intervening conflicting identity', async () => {
    const a = await snapshot(),
      b = await snapshot({ issuer: key(4) });
    const r = verifyRecovery(beginRecovery(a, b), a);
    expect(r.strictStatus).toBe('healthy');
    expect(r.exitCode).toBe(2);
    expect(r.resources.some((x) => x.identityReview)).toBe(true);
  });
  it('requires review of missing observations even if final evidence is complete', async () => {
    const a = await snapshot(),
      b = await snapshot({ overrides: { lookup: async () => new Map() } });
    expect(verifyRecovery(beginRecovery(a, b), a).exitCode).toBe(2);
  });
});
describe('SR008 Core', () => {
  it('fails closed on incompatible projects and excess samples before assessment', async () => {
    const a = await snapshot();
    const other = await snapshot({ plan: { ...blueprint, project: 'other' } });
    expect(() => assessEnvironment(a, other, 'advisory')).toThrow('mismatch');
    expect(() =>
      parse(rehash({ ...a, samples: Array(401).fill(a.samples[0]) })),
    ).toThrow();
  });
  it('requires registered roots in both positions even for advisory and rejects unchecked plans', async () => {
    const doc = await snapshot();
    for (const copy of [
      structuredClone(doc),
      recoveryPlan(doc, doc) as unknown as Checkpoint,
      compareCheckpoints(doc, doc) as unknown as Checkpoint,
    ]) {
      expect(() => assessEnvironment(copy, doc)).toThrow();
      expect(() => assessEnvironment(doc, copy, 'advisory')).toThrow();
    }
    expect(() => assessEnvironment(doc, doc, 'warn' as 'strict')).toThrow();
  });
  it('round trips canonical inputs without mutation, ordering changes or sample disclosure', async () => {
    const doc = await snapshot(),
      bytes = JSON.stringify(doc);
    const imported = parse(bytes);
    const report = assessEnvironment(doc, imported);
    expect(report).toMatchObject({
      version: 'sr008-ci-report-1',
      policy: 'strict',
      status: 'healthy',
      exitCode: 0,
      counts: { total: 5, attention: 0 },
      before: { digest: doc.digest },
      provenance: 'unauthenticated',
      submissionHistory: 'unchecked',
      executable: false,
    });
    expect(assessEnvironment(doc, doc, 'advisory')).toEqual({
      ...report,
      policy: 'advisory',
    });
    expect(report.resources.map((r) => r.id)).toEqual(
      doc.resources.map((r) => r.id),
    );
    expect(JSON.stringify(report)).not.toContain(key(1));
    expect(JSON.stringify(report)).not.toContain(address);
    report.resources[0]!.blockedBy.push('edited');
    expect(assessEnvironment(doc, doc).resources[0]!.blockedBy).toEqual([]);
    expect(JSON.stringify(doc)).toBe(bytes);
  });
  it.each(['line', 'code', 'instance', key(1)])(
    'requires attention on repeated absence %s',
    async (missing) => {
      const doc = await snapshot({ missing });
      const report = assessEnvironment(doc, doc);
      expect(report).toMatchObject({
        status: 'attention-required',
        pipeline: 'stop',
        exitCode: 2,
      });
      expect(
        report.resources.some((r) => r.ledger === 'missing' && r.attention),
      ).toBe(true);
      expect(assessEnvironment(doc, doc, 'advisory')).toEqual({
        ...report,
        policy: 'advisory',
        pipeline: 'continue',
        exitCode: 0,
      });
    },
  );
  it('flags complete, unchanged but unauthorized lines', async () => {
    const doc = await snapshot({
      overrides: {
        trustlines: async (_, qs) =>
          new Map(
            qs.map((q) => [
              q.id,
              {
                ...q,
                state: 'present' as const,
                ledger: 12,
                flags: 0,
                balance: '0',
                limit: '10',
                buyingLiabilities: '0',
                sellingLiabilities: '0',
                lastModifiedLedgerSeq: 11,
                sponsorship: 'unavailable' as const,
              },
            ]),
          ),
      },
    });
    expect(doc.complete).toBe(true);
    expect(
      assessEnvironment(doc, doc).resources.find((r) => r.type === 'trustline'),
    ).toMatchObject({
      classification: 'unchanged',
      attention: true,
      current: 'trustline-unauthorized',
      action: 'manual-review',
    });
  });
  it('keeps missing baseline evidence and incomplete current evidence visible', async () => {
    const doc = await snapshot(),
      bad = await snapshot({ unavailable: true });
    for (const [a, b] of [
      [bad, doc],
      [doc, bad],
      [bad, bad],
    ] as const) {
      expect(assessEnvironment(a, b).exitCode).toBe(2);
      expect(assessEnvironment(a, b, 'advisory')).toMatchObject({
        status: 'attention-required',
        exitCode: 0,
      });
    }
  });
  it('preserves issuer conflicts and transitive blocking order', async () => {
    const report = assessEnvironment(
      await snapshot(),
      await snapshot({ issuer: key(4) }),
    );
    expect(report.resources.find((r) => r.type === 'asset')).toMatchObject({
      classification: 'conflicting-identity',
      action: 'review-issuer',
    });
    expect(report.resources.at(-1)?.blockedBy).toContain(
      'trustline:buyer:coin',
    );
    expect(report.exitCode).toBe(2);
  });
  it('distinguishes changed balances from recreation and blocks inconsistent ledgers', async () => {
    const doc = await snapshot();
    expect(
      assessEnvironment(
        doc,
        await snapshot({ balance: '1', ledger: 13 }),
      ).resources.find((r) => r.id === 'account:buyer'),
    ).toMatchObject({
      configuration: 'unchanged',
      ledger: 'changed',
      action: 'manual-review',
      attention: true,
    });
    expect(
      assessEnvironment(doc, await snapshot({ balance: '1' })).resources.find(
        (r) => r.id === 'account:buyer',
      ),
    ).toMatchObject({ ledger: 'unknown', attention: true });
  });
  it('retains configuration removals and additions in plan order', async () => {
    const doc = await snapshot(),
      partial = await snapshot({
        plan: {
          ...blueprint,
          trustlines: [],
          contracts: blueprint.contracts.map((c) => ({ ...c, dependsOn: [] })),
        },
      });
    expect(assessEnvironment(doc, partial).resources.at(-1)).toMatchObject({
      classification: 'removed',
      attention: true,
    });
    expect(
      assessEnvironment(partial, doc).resources.find(
        (r) => r.type === 'trustline',
      ),
    ).toMatchObject({ configuration: 'newly-configured', attention: true });
  });
});
function rehash(doc: Checkpoint) {
  const body = { ...doc, digest: undefined };
  return JSON.stringify({
    ...body,
    digest: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
  });
}
describe('checkpoint', () => {
  it('round trips exact quantities and canonical plan order independently of declaration order', async () => {
    const doc = await snapshot();
    expect(doc.complete).toBe(true);
    expect(doc.samples[0]).toMatchObject({
      sequence: value,
      result: { balanceStroops: value },
    });
    expect(parse(JSON.stringify(doc))).toEqual(doc);
    expect(
      await snapshot({
        plan: { ...blueprint, accounts: [...blueprint.accounts].reverse() },
      }),
    ).toEqual(doc);
  });
  it.each([
    'version',
    'network',
    'extra',
    'missing',
    'duplicate',
    'derived',
    'digest',
    'amount',
    'precision',
    'address',
    'hash',
    'ttl',
    'order',
    'protocol',
  ])('rejects %s tampering even with a fresh outer checksum', async (kind) => {
    // Tamper with the wire document. Captured evidence is immutable.
    const doc: Checkpoint = JSON.parse(JSON.stringify(await snapshot()));
    const first = doc.samples[0]!;
    const last = doc.samples.at(-1)!;
    if (
      first.type !== 'account' ||
      first.result?.state !== 'present' ||
      last.type !== 'contract' ||
      last.result?.kind !== 'wasm'
    )
      throw Error();
    switch (kind) {
      case 'version':
        Object.assign(doc, { version: 'future' });
        break;
      case 'network':
        Object.assign(doc.blueprint, { network: 'mainnet' });
        break;
      case 'extra':
        Object.assign(first, { credential: 'forbidden' });
        break;
      case 'missing':
        Reflect.deleteProperty(doc, 'complete');
        break;
      case 'duplicate':
        doc.samples[1] = first;
        break;
      case 'derived':
        doc.resources[0]!.state = 'absent';
        break;
      case 'digest':
        doc.blueprintDigest = hash;
        break;
      case 'amount':
        first.result.balanceStroops = '0.1';
        break;
      case 'precision':
        first.sequence = '9223372036854775808';
        break;
      case 'address':
        first.address = key(2);
        break;
      case 'hash':
        last.result.code.hash = '2'.repeat(64);
        break;
      case 'ttl':
        last.result.instance.liveUntilLedgerSeq = 2;
        break;
      case 'order':
        doc.samples.reverse();
        break;
      case 'protocol':
        first.protocol = 30;
        last.protocol = 27;
        break;
    }
    expect(() => parse(rehash(doc))).toThrow('Invalid');
  });
  it('rejects stale checksums, escaped duplicate keys, rounded integers and oversized documents', async () => {
    const doc = await snapshot(),
      s = JSON.stringify(doc);
    for (const bad of [
      s.replace(doc.digest, hash),
      s.replace('"project":', '"projec\\u0074":"example","project":'),
      s.replace('"ledger":12', '"ledger":12.0000000000000001'),
      s + ' '.repeat(MAX_CHECKPOINT_BYTES),
    ])
      expect(() => parse(bad)).toThrow();
  });
  it('keeps local artifact failures private and excludes raw binding maps', async () => {
    const doc = await snapshot({ unavailable: true });
    expect(doc.complete).toBe(false);
    expect(JSON.stringify(doc)).not.toMatch(
      /private-path|"bindings"|"accounts":\{/,
    );
  });
  it('refuses wrong network and substituted contract addresses', async () => {
    await expect(
      snapshot({
        overrides: {
          lookup: async () =>
            new Map([
              [
                key(1),
                { state: 'unknown', reason: 'network-identity-mismatch' },
              ],
            ]),
        },
      }),
    ).rejects.toThrow();
    await expect(
      snapshot({
        overrides: {
          contract: async () => ({
            kind: 'missing-instance',
            ledger: 12,
            address: StrKey.encodeContract(Buffer.alloc(32, 4)),
          }),
        },
      }),
    ).rejects.toThrow();
  });
});
describe('comparison', () => {
  it('separates configuration additions and removals from ledger absence', async () => {
    const a = await snapshot(),
      b = await snapshot({
        plan: {
          ...blueprint,
          accounts: [...blueprint.accounts, { name: 'new' }],
        },
      });
    expect(
      compareCheckpoints(a, b).changes.find((c) => c.id === 'account:new'),
    ).toMatchObject({ configuration: 'newly-configured', ledger: 'unknown' });
    expect(compareCheckpoints(b, a).changes.at(-1)).toMatchObject({
      classification: 'removed',
      ledger: 'not-compared',
    });
  });
  it('rejects cross-project evidence', async () => {
    const b = await snapshot({ plan: { ...blueprint, project: 'other' } });
    const before = await snapshot();
    expect(() => compareCheckpoints(b, before)).toThrow();
  });
  it('distinguishes account changes from configuration drift', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, balance: '1', sequence: '99' });
    expect(compareCheckpoints(a, b).changes[0]).toMatchObject({
      configuration: 'unchanged',
      ledger: 'changed',
      reason: 'balance-and-sequence-changed',
    });
    expect(recoveryPlan(a, b).actions[0]?.action).toBe('manual-review');
  });
  it('reports issuer conflicts across resolved identities', async () => {
    const changes = compareCheckpoints(
      await snapshot(),
      await snapshot({ issuer: key(3) }),
    ).changes;
    expect(
      changes
        .filter((r) => r.classification === 'conflicting-identity')
        .map((r) => r.type),
    ).toEqual(['account', 'asset', 'trustline']);
  });
  it('does not infer absence from incomplete, timed out or malformed reads', async () => {
    for (const lookup of [
      async () => new Map(),
      async () =>
        new Map([
          [key(1), { state: 'unknown', reason: 'rpc-timeout' } as const],
        ]),
      async () => new Map([[key(1), { state: 'absent', ledger: -1 } as const]]),
    ]) {
      const row = compareCheckpoints(
        await snapshot(),
        await snapshot({ overrides: { lookup } }),
      ).changes[0];
      expect(row?.ledger).toBe('unknown');
    }
  });
  it('distinguishes elapsed TTL from proof of deletion or reset', async () => {
    const report = compareCheckpoints(
      await snapshot(),
      await snapshot({ ledger: 17, missing: 'instance' }),
    );
    expect(report.changes.at(-1)).toMatchObject({
      previousTTLExpired: true,
      ledger: 'missing',
    });
    expect(report.reset).toBe('not-inferred');
  });
  it('blocks on ledger regression even with a negative read', async () => {
    const plan = recoveryPlan(
      await snapshot(),
      await snapshot({ ledger: 11, missing: key(1) }),
    );
    expect(plan.actions[0]).toMatchObject({
      action: 'blocked',
      reason: 'ledger-regression',
    });
  });
});
describe('recovery', () => {
  it('blocks contradictory evidence for one account at the same ledger', async () => {
    const report = recoveryPlan(
      await snapshot(),
      await snapshot({ missing: key(1) }),
    );
    expect(report.actions[0]).toMatchObject({
      ledger: 'unknown',
      action: 'blocked',
      reason: 'inconsistent-same-ledger',
    });
    expect(report.actions[3]?.blockedBy).toContain('account:buyer');
  });
  it('orders proposals deterministically and preserves untouched inputs', async () => {
    const doc = await snapshot(),
      original = JSON.stringify(doc);
    const first = recoveryPlan(doc, doc);
    expect(first.actions.every((r) => r.action === 'no-action')).toBe(true);
    expect(first.actions.map((r) => r.id)).toEqual([
      'account:buyer',
      'account:issuer',
      'asset:coin',
      'trustline:buyer:coin',
      'contract:store',
    ]);
    expect(first).toEqual(recoveryPlan(parse(original), parse(original)));
    expect(JSON.stringify(doc)).toBe(original);
  });
  it('propagates missing holder through line to contract without assuming submission outcome', async () => {
    const plan = recoveryPlan(
      await snapshot(),
      await snapshot({ ledger: 13, missing: key(1) }),
    );
    expect(plan).toMatchObject({
      executable: false,
      submissionHistory: 'unchecked',
    });
    expect(plan.actions[0]?.blockingConditions).toContain(
      'submission-history-unchecked',
    );
    expect(plan.actions[0]?.action).toBe('review-account');
    expect(plan.actions[3]).toMatchObject({
      action: 'blocked',
      blockedBy: ['account:buyer'],
    });
    expect(plan.actions[4]).toMatchObject({
      action: 'blocked',
      blockedBy: ['trustline:buyer:coin'],
    });
  });
  it.each<[Options, string]>([
    [{ missing: 'code' }, 'review-wasm-upload'],
    [{ missing: 'instance' }, 'review-contract-creation'],
    [{ code: '2'.repeat(64) }, 'verify-artifact'],
    [{ unsupported: true }, 'unsupported'],
    [{ unavailable: true }, 'verify-artifact'],
  ])('limits %j to %s', async (o, action) => {
    const plan = recoveryPlan(
      await snapshot(),
      await snapshot({ ledger: 13, ...o }),
    );
    expect(plan.actions.at(-1)?.action).toBe(action);
    expect(plan.executable).toBe(false);
  });
  it('proposes only line review when dependencies are present and blocks downstream', async () => {
    const plan = recoveryPlan(
      await snapshot(),
      await snapshot({ ledger: 13, missing: 'line' }),
    );
    expect(plan.actions.slice(-2).map((a) => a.action)).toEqual([
      'review-trustline',
      'blocked',
    ]);
  });
});

describe('public API integrity', () => {
  function rejectBoth(clean: Checkpoint, invalid: Checkpoint) {
    for (const fn of [compareCheckpoints, recoveryPlan]) {
      expect(() => fn(clean, invalid)).toThrow(
        /captureCheckpoint or parseCheckpoint/,
      );
      expect(() => fn(invalid, clean)).toThrow(
        /captureCheckpoint or parseCheckpoint/,
      );
    }
  }

  it.each([
    'present sample with absent summary',
    'absent sample with present summary',
    'reason',
    'overall completeness',
    'resource completeness',
    'dependencies',
    'blockers',
    'account address',
    'asset issuer',
    'line holder',
    'contract hash',
    'digest',
    'blueprint digest',
    'sample order',
    'duplicate resource',
    'version',
    'unexpected member',
    'rehashed contradiction',
  ])('refuses %s as previous or current evidence', async (kind) => {
    const clean = await snapshot();
    const source =
      kind === 'absent sample with present summary'
        ? await snapshot({ missing: key(1) })
        : clean;
    const doc: Checkpoint = JSON.parse(JSON.stringify(source));
    const buyer = doc.resources[0]!,
      store = doc.resources[4]!;
    const account = doc.samples[0]!,
      line = doc.samples[3]!,
      contract = doc.samples[4]!;
    switch (kind) {
      case 'present sample with absent summary':
        buyer.state = 'absent';
        break;
      case 'absent sample with present summary':
        buyer.state = 'present';
        break;
      case 'reason':
        Object.assign(buyer, { reason: 'account-not-found' });
        break;
      case 'overall completeness':
        doc.complete = false;
        break;
      case 'resource completeness':
        buyer.complete = false;
        break;
      case 'dependencies':
        store.dependencies.length = 0;
        break;
      case 'blockers':
        store.blockedBy.push('account:buyer');
        break;
      case 'account address':
        Object.assign(account, { address: key(5) });
        break;
      case 'asset issuer':
        Object.assign(doc.resources[2]!.identity!, { issuer: key(5) });
        break;
      case 'line holder':
        if (line.type !== 'trustline' || line.result?.state !== 'present')
          throw Error();
        line.result.holder = key(5);
        break;
      case 'contract hash':
        if (contract.type !== 'contract' || contract.result?.kind !== 'wasm')
          throw Error();
        contract.result.code.hash = '2'.repeat(64);
        break;
      case 'digest':
        doc.digest = hash;
        break;
      case 'blueprint digest':
        doc.blueprintDigest = hash;
        break;
      case 'sample order':
        doc.samples.reverse();
        break;
      case 'duplicate resource':
        doc.resources[1]!.id = buyer.id;
        break;
      case 'version':
        Object.assign(doc, { version: 'future' });
        break;
      case 'unexpected member':
        Object.assign(doc, { extra: true });
        break;
      case 'rehashed contradiction':
        buyer.state = 'absent';
        doc.digest = JSON.parse(rehash(doc)).digest;
        break;
    }
    expect(doc).not.toEqual(source);
    rejectBoth(clean, doc);
    expect(() => parse(JSON.stringify(doc))).toThrow();
    if (kind !== 'digest') {
      const forged = rehash(doc);
      expect(() => parse(forged)).toThrow();
      rejectBoth(clean, JSON.parse(forged));
    }
  });

  it('accepts capture and parser results with identical deterministic decisions', async () => {
    const a = await snapshot(),
      b = await snapshot({ ledger: 13, missing: key(1) });
    const imported = parse(JSON.stringify(b));
    for (const fn of [compareCheckpoints, recoveryPlan]) {
      const expected = JSON.stringify(fn(a, b));
      expect(JSON.stringify(fn(parse(JSON.stringify(a)), imported))).toBe(
        expected,
      );
      expect(JSON.stringify(fn(a, imported))).toBe(expected);
    }
    expect(recoveryPlan(a, imported).actions[0]?.action).toBe('review-account');
  });
  it('rejects identical copies, proxies and lookalikes before reading their properties', async () => {
    const clean = await snapshot();
    let reads = 0;
    const proxy = new Proxy(clean, {
      get() {
        reads++;
        throw Error();
      },
    });
    for (const copy of [
      structuredClone(clean),
      Object.freeze({ ...clean }),
      JSON.parse(JSON.stringify(clean)),
      Object.create(clean),
      proxy,
    ]) {
      rejectBoth(clean, copy);
    }
    expect(reads).toBe(0);
  });
  it('protects the entire validated graph including evidence shared with decision results', async () => {
    function frozen(value: unknown) {
      if (!value || typeof value !== 'object') return;
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) frozen(child);
    }
    const original = await snapshot();
    for (const doc of [original, parse(JSON.stringify(original))]) {
      const expected = JSON.stringify(recoveryPlan(doc, doc));
      frozen(doc);
      expect(Reflect.set(doc.resources[0]!, 'state', 'absent')).toBe(false);
      expect(() => doc.samples.reverse()).toThrow();
      expect(() => doc.blueprint.contracts[0]!.dependsOn.pop()).toThrow();
      for (const row of [
        compareCheckpoints(doc, doc).changes[0]!,
        recoveryPlan(doc, doc).actions[0]!,
      ]) {
        const s = row.after!.sample;
        if (s.type !== 'account' || s.result?.state !== 'present')
          throw Error();
        expect(Reflect.set(s.result, 'balanceStroops', '42')).toBe(false);
        expect(Reflect.set(row.before!.dependencies, 0, 'bad')).toBe(false);
        row.blockedBy.push('local-report-edit');
      }
      expect(JSON.stringify(recoveryPlan(doc, doc))).toBe(expected);
    }
  });
  it('blocks contradictory active instance reads despite unavailable local bytes', async () => {
    const a = await snapshot({ unavailable: true }),
      b = await snapshot({ missing: 'instance' });
    expect(a.resources.at(-1)).toMatchObject({
      state: 'present',
      complete: false,
    });
    expect(recoveryPlan(a, b).actions.at(-1)).toMatchObject({
      ledger: 'unknown',
      reason: 'inconsistent-same-ledger',
      action: 'blocked',
    });
  });
  it('preserves non-atomic code evidence as unknown across a round trip', async () => {
    const entry = { hash, modified: 10, liveUntilLedgerSeq: 14, ledger: 12 };
    const doc = await snapshot({
      overrides: {
        contract: async () => ({
          kind: 'missing-code',
          address,
          instance: entry,
          codeLedger: 13,
        }),
      },
    });
    const imported = parse(JSON.stringify(doc));
    expect(imported.resources.at(-1)).toMatchObject({
      state: 'unknown',
      reason: 'ledger-mismatch',
      complete: false,
    });
    expect(
      recoveryPlan(await snapshot(), imported).actions.at(-1),
    ).toMatchObject({ ledger: 'unknown', action: 'blocked' });
  });
});
