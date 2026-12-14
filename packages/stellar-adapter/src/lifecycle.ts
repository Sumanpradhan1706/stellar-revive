import { xdr } from '@stellar/stellar-sdk';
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
  check(typeof value === 'string' && /^[1-9][0-9]{0,10}$/.test(value));
  return BigInt(value);
}
export function lifecycleTransport(exchange: RpcExchange) {
  if (typeof exchange !== 'function')
    throw new Error('Expected controlled RPC exchange.');
  let id = 0;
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
  return {
    async send(signed: string, hash: string, signal: AbortSignal) {
      check(transactionHash(signed) === hash);
      const r = await call('sendTransaction', { transaction: signed }, signal);
      check(r.hash === hash);
      const status = r.status;
      check(
        status === 'ERROR' ||
          status === 'TRY_AGAIN_LATER' ||
          status === 'PENDING' ||
          status === 'DUPLICATE',
      );
      check(status === 'ERROR' || !('errorResultXdr' in r));
      return status;
    },
    async lookup(
      hash: string,
      signed: string,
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
        r.latestLedger >= observedLedger &&
          (r.latestLedger === r.oldestLedger
            ? oldest === latest
            : oldest < latest),
      );
      const status = r.status;
      if (status === 'NOT_FOUND') {
        // Stellar RPC also serializes zero values for a missing transaction.
        check(
          (!('ledger' in r) || r.ledger === 0) &&
            (!('createdAt' in r) || r.createdAt === '0') &&
            (!('applicationOrder' in r) || r.applicationOrder === 0) &&
            (!('feeBump' in r) || r.feeBump === false) &&
            !('envelopeXdr' in r) &&
            !('resultXdr' in r) &&
            !('resultMetaXdr' in r),
        );
        return status;
      }
      check(status === 'SUCCESS' || status === 'FAILED');
      check(
        ledger(r.ledger) &&
          r.ledger > observedLedger &&
          r.ledger >= r.oldestLedger &&
          r.ledger <= r.latestLedger &&
          r.feeBump === false &&
          r.envelopeXdr === signed &&
          transactionHash(signed) === hash &&
          typeof r.resultXdr === 'string',
      );
      const env = xdr.TransactionEnvelope.fromXdr(signed, 'base64');
      check(env.type === 'envelopeTypeTx');
      const { tx } = env.v1;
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
          op.tr.type === 'createAccount',
      );
      check(
        (result.type === 'txSuccess') === (status === 'SUCCESS') &&
          (op.tr.createAccountResult.type === 'createAccountSuccess') ===
            (status === 'SUCCESS'),
      );
      return status;
    },
  };
}
