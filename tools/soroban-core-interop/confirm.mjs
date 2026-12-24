import assert from 'node:assert/strict';
import { x, enc, decode, hash } from '../soroban-rpc-interop/policy.mjs';
import { hex, commitment, expectedReturn, instance, code } from './prepare.mjs';

function accountEntry(row) {
  return new x.LedgerEntry({
    data: decode('LedgerEntryData', row.xdr),
    lastModifiedLedgerSeq: row.lastModifiedLedgerSeq,
    ext: decode('LedgerEntryExt', row.extXdr),
  });
}
function accountChange(changes, from, ledger) {
  assert.deepEqual(
    changes.map((c) => c.type),
    ['ledgerEntryState', 'ledgerEntryUpdated'],
  );
  const next = changes[1].updated;
  assert.equal(enc(changes[0].state), enc(from));
  assert.equal(next.lastModifiedLedgerSeq, ledger);
  assert.equal(next.ext.type, 'v0');
  assert.equal(next.data.type, 'account');
  return next;
}
function amountChange(changes, from, ledger, amount) {
  const next = accountChange(changes, from, ledger);
  assert.equal(
    enc(next.data.account),
    enc(
      new x.AccountEntry({
        ...from.data.account,
        balance: from.data.account.balance + amount,
      }),
    ),
  );
  return next;
}
export function accounting(pre, post, processing, ledger, closed, fee) {
  const meta = processing.txApplyProcessing.v4,
    charged = processing.result.result.feeCharged;
  assert(charged >= 100n && charged <= fee);
  const debit = amountChange(
    processing.feeProcessing,
    accountEntry(pre.account),
    ledger,
    -fee,
  );
  const applied = accountChange(meta.txChangesBefore, debit, ledger);
  assert.equal(meta.txChangesAfter.length, 0);
  const ext = x.AccountEntryExt.v1(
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
              seqLedger: ledger,
              seqTime: closed,
            }),
          ),
        }),
      ),
    }),
  );
  assert.equal(
    enc(applied.data.account),
    enc(
      new x.AccountEntry({
        ...debit.data.account,
        seqNum: pre.source.seqNum + 1n,
        ext,
      }),
    ),
  );
  const refund = fee - charged;
  let end = applied;
  if (refund > 0n)
    end = amountChange(
      processing.postTxApplyFeeProcessing,
      applied,
      ledger,
      refund,
    );
  else assert.equal(processing.postTxApplyFeeProcessing.length, 0);
  assert.equal(enc(accountEntry(post.account)), enc(end));
  assert.equal(pre.source.balance - post.source.balance, charged);
  const split = meta.sorobanMeta.ext;
  let parts = null;
  if (split.type === 'v1') {
    const {
      totalNonRefundableResourceFeeCharged: n,
      totalRefundableResourceFeeCharged: r,
      rentFeeCharged: rent,
    } = split.v1;
    assert(n >= 0n && rent >= 0n && r >= rent && n + r === charged - 100n);
    parts = {
      nonRefundable: String(n),
      refundableCharged: String(r),
      rent: String(rent),
    };
  } else assert.equal(split.type, 'v0');
  return {
    balanceBefore: String(pre.source.balance),
    balanceAfter: String(post.source.balance),
    sequenceBefore: String(pre.source.seqNum),
    sequenceAfter: String(post.source.seqNum),
    inclusion: '100',
    declaredResource: String(fee - 100n),
    submitted: String(fee),
    feeCharged: String(charged),
    balanceDelta: String(post.source.balance - pre.source.balance),
    refund: String(refund),
    resourceCharged: String(charged - 100n),
    parts,
  };
}
export function writes(f, kind, changes, ledger, post) {
  const create = kind === 'create',
    key = create ? f.instance : f.code;
  assert.equal(changes.length, 2);
  const created = changes.map((c) => {
    assert.equal(c.type, 'ledgerEntryCreated');
    assert.equal(c.created.ext.type, 'v0');
    assert.equal(c.created.lastModifiedLedgerSeq, ledger);
    return c.created;
  });
  const ttl = created.find((c) => c.data.type === 'ttl').data.ttl;
  assert.equal(hex(ttl.keyHash), commitment(key));
  const row = post.live[Number(create)];
  assert.equal(ttl.liveUntilLedgerSeq, row.liveUntilLedgerSeq);
  assert(ttl.liveUntilLedgerSeq > post.s.ledger);
  const changed = created.find((c) => c.data.type !== 'ttl');
  assert.equal(enc(changed), enc(accountEntry(row)));
  if (create) instance(f, changed.data);
  else code(f, changed.data);
  return {
    keyHash: commitment(key),
    modified: ledger,
    entry: commitment(changed.data),
    liveUntil: ttl.liveUntilLedgerSeq,
    remainingInclusive: ttl.liveUntilLedgerSeq - post.s.ledger + 1,
  };
}
export function applied(f, tx, processing) {
  const result = processing.result.result;
  assert.equal(result.result.type, 'txSuccess');
  assert.equal(result.result.results.length, 1);
  const op = result.result.results[0];
  assert.equal(op.type, 'opInner');
  assert.equal(op.tr.type, 'invokeHostFunction');
  const outcome = op.tr.invokeHostFunctionResult;
  assert.equal(outcome.type, 'invokeHostFunctionSuccess');
  const meta = processing.txApplyProcessing;
  assert.equal(meta.type, 'v4');
  assert.equal(meta.v4.operations.length, 1);
  const { events } = meta.v4.operations[0],
    value = meta.v4.sorobanMeta.returnValue;
  assert.equal(events.length, 0);
  assert.equal(meta.v4.events.length, 0);
  assert.equal(enc(value), enc(expectedReturn(f, tx.kind)));
  assert.equal(
    hex(outcome.success),
    commitment(
      new x.InvokeHostFunctionSuccessPreImage({ returnValue: value, events }),
    ),
  );
  return {
    transaction: result.result.type,
    operation: outcome.type,
    returnValue: enc(value),
    successHash: hex(outcome.success),
    result: commitment(result),
    metadata: commitment(meta),
    operationEvents: events.length,
    transactionEvents: meta.v4.events.length,
    diagnostics: meta.v4.diagnosticEvents.length,
  };
}
export function history(pre, post, ledgers, receipt, tx, envelope) {
  const a = pre.s,
    b = post.s;
  assert.equal(receipt.status, 'SUCCESS');
  assert.equal(receipt.txHash, tx.id);
  assert.equal(receipt.envelopeXdr, envelope);
  assert.equal(receipt.feeBump, false);
  assert.equal(receipt.applicationOrder, 1);
  assert(
    receipt.ledger > a.ledger &&
      receipt.ledger <= b.ledger &&
      receipt.latestLedger <= b.ledger,
  );
  assert.equal(ledgers.length, b.ledger - a.ledger);
  let prev = a.id,
    lastTime = a.time,
    found;
  const hashes = [];
  for (const [i, row] of ledgers.entries()) {
    const header = decode('LedgerHeader', row.headerXdr);
    assert.equal(row.hash, commitment(header));
    assert.equal(hex(header.previousLedgerHash), prev);
    assert.equal(header.ledgerSeq, a.ledger + i + 1);
    assert.equal(header.ledgerSeq, row.sequence);
    assert.equal(header.ledgerVersion, a.protocol);
    assert.equal(header.baseFee, 100);
    assert.equal(header.baseReserve, 5000000);
    assert.equal(String(header.scpValue.closeTime), row.ledgerCloseTime);
    assert(header.scpValue.closeTime >= BigInt(lastTime));
    lastTime = Number(header.scpValue.closeTime);
    if (row.sequence === receipt.latestLedger)
      assert.equal(row.ledgerCloseTime, receipt.latestLedgerCloseTime);
    if (row.sequence === receipt.oldestLedger)
      assert.equal(row.ledgerCloseTime, receipt.oldestLedgerCloseTime);
    const meta = decode('LedgerCloseMeta', row.metadataXdr);
    assert.equal(meta.type, 'v2');
    const m = meta.v2;
    assert.equal(hex(m.ledgerHeader.hash), row.hash);
    assert.equal(enc(m.ledgerHeader.header), row.headerXdr);
    assert.equal(m.upgradesProcessing.length, 0);
    assert.equal(header.scpValue.upgrades.length, 0);
    assert.equal(m.evictedKeys.length, 0);
    assert.equal(
      m.txProcessing.length,
      row.sequence === receipt.ledger ? 1 : 0,
    );
    const set = new x.TransactionResultSet({
      results: m.txProcessing.map((t) => t.result),
    });
    assert.equal(commitment(set), hex(header.txSetResultHash));
    assert.equal(m.txSet.type, 'v1TxSet');
    const { previousLedgerHash, phases } = m.txSet.v1TxSet;
    assert.equal(hex(previousLedgerHash), prev);
    assert.equal(phases.length, 2);
    assert.equal(phases[0].type, 'v0Components');
    assert.equal(phases[0].v0Components.length, 0);
    assert.equal(phases[1].type, 'parallelTxsComponent');
    const stages = phases[1].parallelTxsComponent.executionStages;
    assert.equal(commitment(m.txSet), hex(header.scpValue.txSetHash));
    if (row.sequence === receipt.ledger) {
      assert.deepEqual(
        stages.map((stage) => stage.map((cluster) => cluster.map(enc))),
        [[[envelope]]],
      );
      assert.equal(row.ledgerCloseTime, receipt.createdAt);
      assert(lastTime >= a.time && lastTime <= a.time + 180);
      const processing = m.txProcessing[0];
      assert.equal(hex(processing.result.transactionHash), tx.id);
      assert.equal(enc(processing.result.result), receipt.resultXdr);
      assert.equal(enc(processing.txApplyProcessing), receipt.resultMetaXdr);
      found = {
        processing,
        ledger: row.sequence,
        closed: header.scpValue.closeTime,
        id: row.hash,
        closeMeta: commitment(meta),
        txSet: commitment(m.txSet),
        results: commitment(set),
      };
    } else assert.equal(stages.length, 0);
    hashes.push(row.hash);
    prev = row.hash;
  }
  assert.equal(prev, b.id);
  assert(found);
  return { ...found, hashes };
}
export function confirm(
  f,
  tx,
  pre,
  post,
  receipt,
  ledgers,
  envelope,
  progress,
) {
  progress.phase = 'inclusion';
  const { processing, ledger, closed, ...proof } = history(
    pre,
    post,
    ledgers,
    receipt,
    tx,
    envelope,
  );
  progress.inclusion = { ledger, closeTime: String(closed), ...proof };
  progress.phase = 'application';
  progress.outcome = applied(f, tx, processing);
  progress.phase = 'accounting';
  progress.fees = accounting(
    pre,
    post,
    processing,
    ledger,
    closed,
    BigInt(tx.body.fee),
  );
  progress.phase = 'postState';
  progress.write = writes(
    f,
    tx.kind,
    processing.txApplyProcessing.v4.operations[0].changes,
    ledger,
    post,
  );
  if (tx.kind === 'create') {
    assert.deepEqual(post.live[0], pre.live[0]);
    progress.constructorState = {
      address: f.address,
      adminFingerprint: hash(f.source),
      amount: '9007199254740993',
      count: '0',
      executable: hash(f.wasm),
    };
  }
  progress.phase = 'verified';
}
