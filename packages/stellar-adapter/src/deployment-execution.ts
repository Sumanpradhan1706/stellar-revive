import { validatedHeader, request as read } from './accounts.js';
import { request } from 'node:https';
import { createHash } from 'node:crypto';
import { boundedExchange } from './creation.js';
import { deploymentTransport } from './lifecycle.js';
import {
  deploymentNetwork,
  verifyDeployment,
  type Prepared,
} from './deployment.js';
import { deploymentSocket } from './deployment-socket.js';

export async function deploymentHistory(
  p: Prepared,
  signedDigest: string,
  observedLedger: number,
  signal: AbortSignal,
) {
  await deploymentNetwork(p, signal);
  const exchange = boundedExchange(
    (method, url, options, receive) => {
      if (method !== 'getTransaction') throw new Error();
      return request(url, options, receive);
    },
    () => undefined,
    true,
  );
  const result = await deploymentTransport(exchange, p).history(
    p.hash,
    signedDigest,
    observedLedger,
    signal,
  );
  const header = validatedHeader(
    await read('getLatestLedger', undefined, signal),
    p.observation.protocol,
    true,
  );
  const now = Math.floor(Date.now() / 1000);
  if (
    header.ledgerSeq !== result.latest ||
    header.scpValue.closeTime !== BigInt(result.closeTime) ||
    now < result.closeTime ||
    now - result.closeTime > 30
  )
    throw new Error();
  return result;
}

// Internal only. Production has no deployment write socket.
export async function dispatchDeployment(
  p: Prepared,
  bytes: Uint8Array,
  signed: string,
  approval: {
    network: string;
    operation: string;
    confirm: boolean;
    digest: string;
    hash: string;
  },
  reservation: {
    version: number;
    state: string;
    signedDigest: string;
    digest: string;
    hash: string;
    observedLedger: number;
    closeTime: number;
  },
  signal: AbortSignal,
  verifyClaim: () => Promise<void>,
) {
  if (
    reservation.version !== 4 ||
    reservation.state !== 'submission-uncertain' ||
    approval.network !== 'testnet' ||
    approval.confirm !== true ||
    approval.operation !== p.operation ||
    approval.hash !== p.hash ||
    reservation.hash !== p.hash ||
    approval.digest !== reservation.digest ||
    createHash('sha256').update(signed).digest('hex') !==
      reservation.signedDigest
  )
    throw new Error();
  verifyDeployment(p, bytes, signed);
  let available = true;
  const exchange = boundedExchange(
    (method, url, options, receive) => {
      if (!available || method !== 'sendTransaction') throw new Error();
      available = false;
      return deploymentSocket(method, url, options, receive);
    },
    () => ({ min: p.minTime, max: p.maxTime, close: reservation.closeTime }),
    true,
    verifyClaim,
  );
  return deploymentTransport(exchange, p).send(
    signed,
    p.hash,
    signal,
    reservation,
  );
}
