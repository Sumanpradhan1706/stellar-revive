import {
  plainFields,
  verifyTransaction,
  type TransactionAdapter,
} from './transactions.js';

export type LifecycleState =
  | 'prepared'
  | 'signed-verified'
  | 'ready-for-authorization'
  | 'submission-attempted'
  | 'pending'
  | 'confirmed-success'
  | 'confirmed-failure'
  | 'outcome-unknown';
export interface LifecycleResult {
  hash: string;
  state: LifecycleState;
  history: LifecycleState[];
  lookups: number;
}
export interface LifecycleTransport {
  send: (
    signed: string,
    hash: string,
    signal: AbortSignal,
  ) => Promise<'PENDING' | 'DUPLICATE' | 'ERROR' | 'TRY_AGAIN_LATER'>;
  lookup: (
    hash: string,
    signed: string,
    observedLedger: number,
    signal: AbortSignal,
  ) => Promise<'SUCCESS' | 'FAILED' | 'NOT_FOUND'>;
}

// A wall-clock timer also bounds injected transports which ignore cancellation.
export class DeadlineError extends Error {}
export async function bounded<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  milliseconds = 2000,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new DeadlineError('Deadline'));
          controller.abort();
        }, milliseconds);
      }),
      operation(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Configure trusted dependencies once. Requests can only supply data and a raw exchange.
export function createLifecycle<T>(
  adapter: TransactionAdapter,
  makeTransport: (exchange: T) => LifecycleTransport,
) {
  return async function runLifecycle(
    input: { artifact: string; digest: string; signed: string },
    exchange: T,
    authorization?: { network: 'testnet'; hash: string; submit: true },
  ): Promise<LifecycleResult> {
    if (!plainFields(input, ['artifact', 'digest', 'signed']))
      throw new Error('Expected transaction files and digest.');
    const { artifact, digest, signed } = input;
    const { hash, evidence, minTime, maxTime } = verifyTransaction(
      artifact,
      digest,
      signed,
      Math.floor(Date.now() / 1000),
      adapter,
    );
    const history: LifecycleState[] = [
      'prepared',
      'signed-verified',
      'ready-for-authorization',
    ];
    let lookups = 0;
    function finish(state: LifecycleState) {
      if (history.at(-1) !== state) history.push(state);
      return { hash, state, history, lookups };
    }
    if (
      !plainFields(authorization, ['network', 'submit', 'hash']) ||
      authorization?.network !== 'testnet' ||
      authorization.submit !== true ||
      authorization.hash !== hash
    )
      return finish('ready-for-authorization');
    const transport = makeTransport(exchange);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(now) || now < minTime || now >= maxTime)
      throw new Error('Transaction outside validity window.');
    history.push('submission-attempted');
    try {
      const ack = await bounded((signal) =>
        transport.send(signed, hash, signal),
      );
      if (ack !== 'PENDING' && ack !== 'DUPLICATE')
        return finish('outcome-unknown');
      history.push('pending');
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise<void>((resolve) => setTimeout(resolve, 500));
        lookups++;
        const status = await bounded((signal) =>
          transport.lookup(hash, signed, evidence.ledger, signal),
        );
        if (status === 'SUCCESS') return finish('confirmed-success');
        if (status === 'FAILED') return finish('confirmed-failure');
        if (status !== 'NOT_FOUND') break;
      }
    } catch {
      /* Never propagate transport payloads or replay a write. */
    }
    return finish('outcome-unknown');
  };
}
