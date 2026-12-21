import { createHash } from 'node:crypto';
import { Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import {
  verifyChanges,
  validateDeployment,
  type Prepared,
} from './deployment.js';
import { parseResponse } from './response.js';
import { transactionHash } from './transaction.js';

// No default network implementation. Only an injected transport can exchange bytes.
export type RpcExchange = (
  request: {
    jsonrpc: '2.0';
    id: number;
    method: 'sendTransaction' | 'getTransaction';
    params: { transaction: string } | { hash: string };
  },
  signal: AbortSignal,
) => Promise<string>;
function check(value: unknown): asserts value {
  if (!value) throw new Error('Unverified RPC outcome.');
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function ledger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 4294967295
  );
}
function timestamp(value: unknown) {
  if (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 4294967295
  )
    return BigInt(value);
  check(typeof value === 'string' && /^[1-9][0-9]{0,10}$/.test(value));
  check(BigInt(value) <= 4294967295n);
  return BigInt(value);
}
// Core 27/30 deducts fees before apply and refunds after the transaction
// set. TransactionResultMetaV1 stores both separately from TransactionMetaV4.
// For this single-signer subset the only transaction-level apply mutation
// is the source sequence update, including the CAP-0021 extension.
function validateApplyChanges(
  meta: xdr.TransactionMetaV4,
  p: Prepared,
  ledger: number,
  closed: bigint,
) {
  const [state, update] = meta.txChangesBefore;
  check(
    meta.txChangesBefore.length === 2 &&
      meta.txChangesAfter.length === 0 &&
      state?.type === 'ledgerEntryState' &&
      update?.type === 'ledgerEntryUpdated',
  );
  const before = state.state,
    after = update.updated;
  check(
    before.data.type === 'account' &&
      after.data.type === 'account' &&
      (before.ext.type === 'v0' ||
        (before.ext.type === 'v1' && before.ext.v1.sponsoringId === null)) &&
      before.ext.toXdr('base64') === after.ext.toXdr('base64') &&
      before.lastModifiedLedgerSeq > 0 &&
      before.lastModifiedLedgerSeq <= ledger &&
      after.lastModifiedLedgerSeq === ledger,
  );
  const old = before.data.value,
    next = after.data.value;
  check(
    old.accountId.toXdr('base64') ===
      Keypair.fromPublicKey(p.intent.source).xdrPublicKey().toXdr('base64') &&
      old.seqNum === BigInt(p.source.sequence) &&
      old.balance >= 0n &&
      old.numSubEntries === 0 &&
      !old.signers.length,
  );
  const [master, low, medium] = old.thresholds.toBytes();
  check(
    master &&
      low !== undefined &&
      medium !== undefined &&
      master >= Math.max(low, medium),
  );
  if (old.ext.type === 'v1') {
    const { liabilities, ext } = old.ext.v1;
    check(liabilities.buying === 0n && liabilities.selling === 0n);
    if (ext.type === 'v2') {
      const v = ext.v2;
      check(
        !v.numSponsored && !v.numSponsoring && !v.signerSponsoringIDs.length,
      );
      if (v.ext.type === 'v3')
        check(
          v.ext.v3.seqLedger <= before.lastModifiedLedgerSeq &&
            v.ext.v3.seqTime <= closed,
        );
    }
  }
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
              seqLedger: ledger,
              seqTime: closed,
            }),
          ),
        }),
      ),
    }),
  );
  const expected = new xdr.AccountEntry({
    ...old,
    seqNum: old.seqNum + 1n,
    ext,
  });
  check(next.toXdr('base64') === expected.toXdr('base64'));
}
export function lifecycleTransport(exchange: RpcExchange) {
  return checkedTransport(exchange);
}
export function deploymentTransport(exchange: RpcExchange, p: Prepared) {
  validateDeployment(p);
  return checkedTransport(exchange, p);
}
function checkedTransport(exchange: RpcExchange, p?: Prepared) {
  if (typeof exchange !== 'function')
    throw new Error('Expected controlled RPC exchange.');
  let id = 0;
  let acknowledged: { hash: string; ledger: number; close: bigint } | undefined;
  async function call(
    method: 'sendTransaction' | 'getTransaction',
    params: { transaction: string } | { hash: string },
    signal: AbortSignal,
  ) {
    const requestId = ++id;
    signal.throwIfAborted();
    const raw = await exchange(
      { jsonrpc: '2.0', id: requestId, method, params },
      signal,
    );
    check(
      !signal.aborted &&
        typeof raw === 'string' &&
        Buffer.byteLength(raw) <= 524288,
    );
    const body = parseResponse(raw, true);
    check(
      record(body) &&
        body.id === requestId &&
        body.jsonrpc === '2.0' &&
        Object.keys(body).length === 3 &&
        record(body.result),
    );
    const result = body.result;
    check(!('error' in result) && ledger(result.latestLedger));
    const fields =
      method === 'sendTransaction'
        ? [
            'hash',
            'status',
            'latestLedger',
            'latestLedgerCloseTime',
            'errorResultXdr',
            'diagnosticEventsXdr',
          ]
        : [
            'txHash',
            'status',
            'latestLedger',
            'latestLedgerCloseTime',
            'oldestLedger',
            'oldestLedgerCloseTime',
            'ledger',
            'createdAt',
            'applicationOrder',
            'feeBump',
            'envelopeXdr',
            'resultXdr',
            'resultMetaXdr',
            'diagnosticEventsXdr',
            'events',
          ];
    check(Object.keys(result).every((key) => fields.includes(key)));
    timestamp(result.latestLedgerCloseTime);
    return result;
  }
  const transport = {
    async send(
      signed: string,
      hash: string,
      signal: AbortSignal,
      observation?: { observedLedger: number; closeTime: number },
    ) {
      check(transactionHash(signed) === hash && (!p || hash === p.hash));
      const r = await call('sendTransaction', { transaction: signed }, signal);
      check(r.hash === hash);
      if (observation) {
        const close = timestamp(r.latestLedgerCloseTime);
        check(
          ledger(r.latestLedger) &&
            r.latestLedger >= observation.observedLedger &&
            (r.latestLedger === observation.observedLedger
              ? close === BigInt(observation.closeTime)
              : close > BigInt(observation.closeTime)),
        );
      }
      if (ledger(r.latestLedger))
        acknowledged = {
          hash,
          ledger: r.latestLedger,
          close: timestamp(r.latestLedgerCloseTime),
        };
      const status = r.status;
      check(
        status === 'ERROR' ||
          status === 'TRY_AGAIN_LATER' ||
          status === 'PENDING' ||
          status === 'DUPLICATE',
      );
      check(status === 'ERROR' || !('errorResultXdr' in r));
      if (p && status === 'ERROR') {
        check(typeof r.errorResultXdr === 'string');
        const failure = xdr.TransactionResult.fromXdr(
          r.errorResultXdr,
          'base64',
        );
        check(
          failure.toXdr('base64') === r.errorResultXdr &&
            failure.result.type !== 'txSuccess' &&
            failure.result.type !== 'txFeeBumpInnerSuccess',
        );
      }
      return status;
    },
    async lookup(
      hash: string,
      signed: string,
      observedLedger: number,
      signal: AbortSignal,
    ) {
      const result = await transport.history(
        hash,
        createHash('sha256').update(signed).digest('hex'),
        observedLedger,
        signal,
      );
      if (result.status === 'RESET') throw new Error('Ledger regression.');
      return result.status;
    },
    async history(
      hash: string,
      signedDigest: string,
      observedLedger: number,
      signal: AbortSignal,
    ) {
      const r = await call('getTransaction', { hash }, signal);
      check(r.txHash === hash);
      check(
        ledger(r.latestLedger) &&
          ledger(r.oldestLedger) &&
          r.oldestLedger <= r.latestLedger,
      );
      const oldest = timestamp(r.oldestLedgerCloseTime),
        latest = timestamp(r.latestLedgerCloseTime);
      check(
        r.latestLedger === r.oldestLedger ? oldest === latest : oldest < latest,
      );
      const range = {
        latest: r.latestLedger,
        oldest: r.oldestLedger,
        oldestCloseTime: Number(oldest),
        closeTime: Number(latest),
      };
      if (
        r.latestLedger < observedLedger ||
        (acknowledged?.hash === hash &&
          (r.latestLedger < acknowledged.ledger ||
            (r.latestLedger === acknowledged.ledger
              ? latest !== acknowledged.close
              : latest <= acknowledged.close)))
      )
        return { ...range, status: 'RESET' as const };
      const status = r.status;
      if (status === 'NOT_FOUND') {
        // Stellar RPC also serializes zero values for a missing transaction.
        check(
          (!('ledger' in r) || r.ledger === 0) &&
            (!('createdAt' in r) || r.createdAt === '0' || r.createdAt === 0) &&
            (!('applicationOrder' in r) || r.applicationOrder === 0) &&
            (!('feeBump' in r) || r.feeBump === false) &&
            !('envelopeXdr' in r) &&
            !('resultXdr' in r) &&
            !('resultMetaXdr' in r),
        );
        return { ...range, status } as const;
      }
      check(status === 'SUCCESS' || status === 'FAILED');
      const signed = r.envelopeXdr;
      check(
        ledger(r.ledger) &&
          r.ledger > observedLedger &&
          r.ledger >= r.oldestLedger &&
          r.ledger <= r.latestLedger &&
          r.feeBump === false &&
          typeof signed === 'string' &&
          signed.length <= (p ? 16384 : 4096) &&
          createHash('sha256').update(signed).digest('hex') === signedDigest &&
          transactionHash(signed) === hash &&
          typeof r.resultXdr === 'string',
      );
      const env = xdr.TransactionEnvelope.fromXdr(signed, 'base64');
      check(
        env.type === 'envelopeTypeTx' &&
          env.toXdr('base64') === signed &&
          env.v1.signatures.length === 1 &&
          env.v1.signatures[0],
      );
      const { tx } = env.v1;
      check(tx.sourceAccount.type === 'keyTypeEd25519');
      const signer = Keypair.fromPublicKey(
        StrKey.encodeEd25519PublicKey(tx.sourceAccount.ed25519.toBytes()),
      );
      const signature = env.v1.signatures[0];
      check(
        Buffer.from(signature.hint.toBytes()).equals(signer.signatureHint()) &&
          signer.verify(Buffer.from(hash, 'hex'), signature.signature),
      );
      const created = timestamp(r.createdAt);
      check(
        tx.cond.type === 'precondTime' &&
          created >= tx.cond.timeBounds.minTime &&
          created <= tx.cond.timeBounds.maxTime,
      );
      check(
        ledger(r.applicationOrder) &&
          (r.ledger === r.latestLedger
            ? created === latest
            : created < latest) &&
          (r.ledger === r.oldestLedger ? created === oldest : created > oldest),
      );
      const decoded = xdr.TransactionResult.fromXdr(r.resultXdr, 'base64');
      check(
        decoded.toXdr('base64') === r.resultXdr &&
          decoded.feeCharged > 0n &&
          decoded.feeCharged <= BigInt(tx.fee),
      );
      const result = decoded.result;
      check(result.type === 'txSuccess' || result.type === 'txFailed');
      const op = result.results[0];
      check(
        result.results.length === 1 &&
          op?.type === 'opInner' &&
          tx.operations.length === 1 &&
          tx.operations[0]?.sourceAccount === null &&
          op.tr.type === tx.operations[0].body.type &&
          (p
            ? op.tr.type === 'invokeHostFunction'
            : op.tr.type === 'createAccount' || op.tr.type === 'changeTrust'),
      );
      if (p) {
        const expected = validateDeployment(p);
        const original = xdr.TransactionEnvelope.fromXdr(
          p.unsignedXdr,
          'base64',
        );
        check(
          hash === p.hash &&
            original.type === 'envelopeTypeTx' &&
            original.v1.tx.toXdr('base64') === tx.toXdr('base64') &&
            op.tr.type === 'invokeHostFunction',
        );
        const outcome = op.tr.invokeHostFunctionResult;
        const success = status === 'SUCCESS';
        check(
          (result.type === 'txSuccess') === success &&
            (outcome.type === 'invokeHostFunctionSuccess') === success,
        );
        check(typeof r.resultMetaXdr === 'string');
        const meta = xdr.TransactionMeta.fromXdr(r.resultMetaXdr, 'base64');
        check(meta.toXdr('base64') === r.resultMetaXdr && meta.type === 'v4');
        validateApplyChanges(meta.v4, p, r.ledger, created);
        const value = meta.v4.sorobanMeta?.returnValue;
        if (outcome.type === 'invokeHostFunctionSuccess') {
          const operation = meta.v4.operations[0];
          check(
            value &&
              value.toXdr('base64') === expected.toXdr('base64') &&
              meta.v4.operations.length === 1 &&
              operation &&
              operation.events.length === 0,
          );
          verifyChanges(p, r.ledger, operation.changes);
          const preimage = new xdr.InvokeHostFunctionSuccessPreImage({
            returnValue: value,
            events: operation.events,
          });
          check(
            createHash('sha256')
              .update(preimage.toXdr())
              .digest()
              .equals(outcome.success.toBytes()),
          );
        } else check(!value && meta.v4.operations.length === 0);
      } else {
        check(op.tr.type === 'createAccount' || op.tr.type === 'changeTrust');
        check(
          (result.type === 'txSuccess') === (status === 'SUCCESS') &&
            (op.tr.type === 'createAccount'
              ? op.tr.createAccountResult.type === 'createAccountSuccess'
              : op.tr.changeTrustResult.type === 'changeTrustSuccess') ===
              (status === 'SUCCESS'),
        );
      }
      return {
        ...range,
        status,
        includedAt: Number(created),
        ledger: r.ledger,
      } as const;
    },
  };
  return transport;
}
