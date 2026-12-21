import type { RequestOptions } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { createHash } from 'node:crypto';
import { TESTNET_RPC_URL, REQUEST_TIMEOUT_MS } from './network.js';
import { lifecycleTransport, type RpcExchange } from './lifecycle.js';
import { transactionAdapter } from './transaction.js';
import {
  accountInspector,
  observationFailure,
  observeCreation,
} from './accounts.js';

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unverified Testnet request.');
}
type Prepared = Parameters<typeof transactionAdapter.verify>[0] & {
  intent: { operation: string; network: string; validForSeconds: number };
};
interface Permit {
  network: string;
  hash: string;
  digest: string;
  submit: boolean;
}
interface Reservation {
  intent: Prepared['intent'];
  observedLedger: number;
  closeTime: number;
  hash: string;
  digest: string;
  signedDigest: string;
  sequence: string;
  state: string;
  minTime: number;
  maxTime: number;
}
const hex = /^[a-f0-9]{64}$/;
type Window = { min: number; max: number; close: number };
export function boundedExchange(
  request: Parameters<typeof creationGateway>[0],
  current: () => Window | undefined,
  deployment = false,
  verifyClaim?: () => Promise<void>,
) {
  const exchange: RpcExchange = async (message, signal) => {
    const { id, method, params } = message;
    check(
      message.jsonrpc === '2.0' &&
        Number.isSafeInteger(id) &&
        id > 0 &&
        Object.keys(params).length === 1,
    );
    if (method === 'getTransaction')
      check('hash' in params && hex.test(params.hash));
    else
      check(
        method === 'sendTransaction' &&
          'transaction' in params &&
          params.transaction.length <= (deployment ? 16384 : 4096),
      );
    const body = JSON.stringify(message);
    check(Buffer.byteLength(body) <= (deployment ? 17408 : 8192));
    const expires = performance.now() + REQUEST_TIMEOUT_MS;
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ]);
    deadline.throwIfAborted();
    let cancel: (() => void) | undefined;
    let stopped = false,
      bodyStarted = false;
    try {
      return await new Promise<string>((resolve, fail) => {
        // Invalidate pending TLS/claim callbacks synchronously on transport failure.
        const reject = (reason: unknown) => {
          stopped = true;
          fail(reason);
        };
        const req = request(
          method,
          TESTNET_RPC_URL,
          {
            method: 'POST',
            agent: false,
            rejectUnauthorized: true,
            signal: deadline,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
            },
          },
          (res) => {
            if (!bodyStarted || res.statusCode !== 200) {
              res.destroy();
              reject(new Error());
              return;
            }
            const bytes: Buffer[] = [];
            let size = 0;
            res.on('error', reject);
            res.on('aborted', () => reject(new Error()));
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 524288) {
                res.destroy();
                reject(new Error());
                return;
              }
              bytes.push(chunk);
            });
            res.on('end', () => {
              try {
                check(
                  res.complete &&
                    !deadline.aborted &&
                    performance.now() < expires,
                );
                resolve(
                  new TextDecoder('utf8', {
                    fatal: true,
                    ignoreBOM: true,
                  }).decode(Buffer.concat(bytes)),
                );
              } catch {
                reject(new Error());
              }
            });
          },
        );
        req.on('error', reject);
        req.once('close', () => {
          if (!bodyStarted) reject(new Error());
        });
        cancel = () => {
          reject(new Error());
          req.destroy();
        };
        deadline.addEventListener('abort', cancel, { once: true });
        const sendBody = () => {
          if (stopped) return;
          stopped = true;
          const window = current();
          const now = Math.floor(Date.now() / 1000);
          if (
            deadline.aborted ||
            performance.now() >= expires ||
            (method === 'sendTransaction' &&
              (!window ||
                now < window.min ||
                now >= window.max ||
                now < window.close ||
                now - window.close > 30))
          ) {
            cancel?.();
            return;
          }
          try {
            bodyStarted = true;
            req.end(body);
          } catch {
            cancel?.();
          }
        };
        // Do not queue an authorized body while DNS or TLS is still pending.
        if (method === 'sendTransaction') {
          req.once('socket', (socket) =>
            socket.once('secureConnect', () => {
              if (!('authorized' in socket) || socket.authorized !== true) {
                cancel?.();
                return;
              }
              if (deployment) {
                if (!verifyClaim) {
                  cancel?.();
                  return;
                }
                void verifyClaim().then(sendBody, () => cancel?.());
              } else sendBody();
            }),
          );
        } else sendBody();
      });
    } catch {
      throw new Error('Testnet exchange failed.');
    } finally {
      stopped = true;
      if (cancel) deadline.removeEventListener('abort', cancel);
    }
  };

  return exchange;
}
// The raw exchange stays private. Only the CLI composition supplies node:https.
export function creationGateway(
  request: (
    method: 'getTransaction' | 'sendTransaction',
    url: string,
    options: RequestOptions,
    receive: (res: IncomingMessage) => void,
  ) => ClientRequest,
) {
  let window: { min: number; max: number; close: number } | undefined;
  const exchange = boundedExchange(request, () => window);
  const rpc = lifecycleTransport(exchange);
  async function dispatch(
    p: Prepared,
    signed: string,
    approval: Permit,
    record: Reservation,
    signal: AbortSignal,
  ) {
    check(
      approval.submit === true &&
        approval.network === 'testnet' &&
        approval.hash === p.hash &&
        approval.digest === record.digest &&
        hex.test(record.digest),
    );
    check(
      record.state === 'submission-uncertain' &&
        record.hash === p.hash &&
        record.minTime === p.minTime &&
        record.maxTime === p.maxTime &&
        record.signedDigest ===
          createHash('sha256').update(signed).digest('hex') &&
        BigInt(record.sequence) === BigInt(p.evidence.sequence) + 1n,
    );
    const i = p.intent;
    check(
      i.network === 'testnet' &&
        JSON.stringify(record.intent) === JSON.stringify(i) &&
        (i.operation === 'ChangeTrust'
          ? i.sourceAddress !== i.issuerAddress &&
            BigInt(i.limitUnits) > 0n &&
            BigInt(i.limitUnits) <= 9223372036854775807n
          : i.operation === 'CreateAccount' &&
            i.sourceAddress !== i.destinationAddress &&
            BigInt(i.startingStroops) >= 10000000n &&
            BigInt(i.startingStroops) <= 1000000000n) &&
        BigInt(i.maxFeeStroops) >= 100n &&
        BigInt(i.maxFeeStroops) <= 10000n &&
        i.validForSeconds >= 30 &&
        i.validForSeconds <= 300 &&
        p.maxTime - p.minTime === i.validForSeconds,
    );
    const rebuilt = transactionAdapter.build(p);
    check(
      rebuilt.hash === p.hash &&
        rebuilt.unsignedXdr === p.unsignedXdr &&
        transactionAdapter.verify(p, signed),
    );
    const now = Math.floor(Date.now() / 1000);
    check(
      now >= p.minTime &&
        now < p.maxTime &&
        record.closeTime <= now &&
        now - record.closeTime <= 30,
    );
    check(!window);
    window = { min: p.minTime, max: p.maxTime, close: record.closeTime };
    return rpc.send(signed, p.hash, signal, record);
  }
  async function destination(address: string, signal?: AbortSignal) {
    const d = (await accountInspector.lookup('testnet', [address], signal)).get(
      address,
    );
    check(d && d.state !== 'unknown');
    return d;
  }
  return Object.freeze({
    observationFailure,
    observe: observeCreation,
    trustlines: accountInspector.trustlines,
    destination,
    dispatch,
    history: rpc.history,
  });
}
