import { addAbortSignal } from 'node:stream';
import { get } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { validClassicAddress } from './accounts.js';
import { REQUEST_TIMEOUT_MS } from './network.js';
import { readResponse } from './response.js';

// Dedicated connection. No redirect handling, pooled socket replay or retry.
function send(url: URL, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    get(url, { agent: false, signal }, resolve).on('error', reject);
  });
}
export async function requestFunding(
  network: string,
  address: string,
  deadline: AbortSignal,
  confirmTestnetFunding: true,
) {
  if (confirmTestnetFunding !== true)
    throw new Error('Explicit Testnet confirmation required.');
  deadline.throwIfAborted();
  if (network !== 'testnet' || !validClassicAddress(address))
    throw new Error('Expected a classic Testnet public address.');
  const url = new URL('https://friendbot.stellar.org/');
  url.searchParams.set('addr', address);
  const signal = AbortSignal.any([
    deadline,
    AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  ]);
  try {
    const response = await send(url, signal);
    if (response.statusCode !== 200) {
      response.destroy();
      return response.statusCode === 429
        ? ('rate-limited' as const)
        : ('http-error' as const);
    }
    const result = await readResponse(
      addAbortSignal(signal, response),
      64 * 1024,
    );
    signal.throwIfAborted();
    if (
      typeof result === 'object' &&
      result !== null &&
      'hash' in result &&
      typeof result.hash === 'string' &&
      /^[a-f0-9]{64}$/i.test(result.hash) &&
      !('error' in result) &&
      !('status' in result) &&
      (!('successful' in result) || result.successful === true)
    )
      return 'acknowledged' as const;
    return 'unrecognized-response' as const;
  } catch {
    return signal.aborted ? ('timeout' as const) : ('indeterminate' as const);
  }
}
