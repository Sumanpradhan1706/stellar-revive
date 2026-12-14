import { randomInt, createHash } from 'node:crypto';
import { readResponse } from './response.js';
import { Keypair, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { REQUEST_TIMEOUT_MS, TESTNET_RPC_URL } from './network.js';

export function validClassicAddress(value: string) {
  return /^G[A-Z2-7]{55}$/.test(value) && StrKey.isValidEd25519PublicKey(value);
}
type Failure =
  | 'rpc-timeout'
  | 'rpc-unavailable'
  | 'invalid-rpc-response'
  | 'network-identity-mismatch';
type Outcome =
  | { state: 'present'; ledger: number; balanceStroops: string }
  | { state: 'absent'; ledger: number }
  | { state: 'unknown'; reason: Failure };
class FailureError extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}
function check(condition: unknown): asserts condition {
  if (!condition) throw new FailureError('invalid-rpc-response');
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
// Keep raw envelopes: SDK 17.5 maps missing/null entries to [].
async function request(
  method: 'getNetwork' | 'getLedgerEntries' | 'getLatestLedger',
  keys?: string[],
  deadline?: AbortSignal,
) {
  const id = randomInt(1, 2147483647);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = deadline ? AbortSignal.any([timeout, deadline]) : timeout;
  try {
    const response = await fetch(TESTNET_RPC_URL, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params: keys ? { keys } : {},
      }),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new FailureError('rpc-unavailable');
    }
    check(response.body);
    const body: unknown = await readResponse(
      response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), {
        signal,
      }),
      method === 'getLatestLedger' ? 8 * 1024 * 1024 : 512 * 1024,
      true,
    );
    signal.throwIfAborted();
    check(object(body) && body.jsonrpc === '2.0' && body.id === id);
    if ('error' in body) throw new FailureError('rpc-unavailable');
    check(Object.keys(body).length === 3 && object(body.result));
    const fields =
      method === 'getNetwork'
        ? ['passphrase', 'protocolVersion', 'friendbotUrl']
        : method === 'getLatestLedger'
          ? [
              'id',
              'sequence',
              'protocolVersion',
              'closeTime',
              'headerXdr',
              'metadataXdr',
            ]
          : ['entries', 'latestLedger'];
    check(Object.keys(body.result).every((k) => fields.includes(k)));
    return body.result;
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && error.name === 'TimeoutError')
    )
      throw new FailureError('rpc-timeout');
    if (error instanceof FailureError) throw error;
    throw new FailureError(
      error instanceof SyntaxError ? 'invalid-rpc-response' : 'rpc-unavailable',
    );
  }
}

async function readAccounts(
  network: string,
  addresses: string[],
  deadline?: AbortSignal,
  capture?: (
    entry: xdr.AccountEntry,
    protocol: number,
    modified: number,
  ) => void,
) {
  if (
    network !== 'testnet' ||
    addresses.length > 100 ||
    new Set(addresses).size !== addresses.length ||
    !addresses.every(validClassicAddress)
  )
    throw new Error('Expected up to 100 unique classic Testnet addresses.');
  const results = new Map<string, Outcome>();
  if (!addresses.length) return results;
  try {
    const identity = await request('getNetwork', undefined, deadline);
    check(
      typeof identity.passphrase === 'string' && identity.passphrase.length > 0,
    );
    if (identity.passphrase !== Networks.TESTNET)
      throw new FailureError('network-identity-mismatch');
    check(
      /^[1-9][0-9]*$/.test(String(identity.protocolVersion)) &&
        ['number', 'string'].includes(typeof identity.protocolVersion) &&
        Number(identity.protocolVersion) <= 4294967295 &&
        (!('friendbotUrl' in identity) ||
          identity.friendbotUrl === 'https://friendbot.stellar.org' ||
          identity.friendbotUrl === 'https://friendbot.stellar.org/'),
    );
    const requested = new Map(
      addresses.map((address) => {
        const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
        const key = xdr.LedgerKey.account(
          new xdr.LedgerKeyAccount({ accountId }),
        ).toXdr('base64');
        return [key, { address, accountId }] as const;
      }),
    );
    const { entries, latestLedger: ledger } = await request(
      'getLedgerEntries',
      [...requested.keys()],
      deadline,
    );
    check(
      typeof ledger === 'number' &&
        Number.isInteger(ledger) &&
        ledger > 0 &&
        ledger <= 4294967295,
    );
    check(Array.isArray(entries) && entries.length <= addresses.length);
    for (const entry of entries) {
      check(
        object(entry) &&
          typeof entry.key === 'string' &&
          typeof entry.xdr === 'string',
      );
      const target = requested.get(entry.key);
      check(target && !results.has(target.address));
      const modified = entry.lastModifiedLedgerSeq;
      check(
        typeof modified === 'number' &&
          Number.isInteger(modified) &&
          modified > 0 &&
          modified <= ledger,
      );
      const data = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
      check(data.type === 'account' && data.toXdr('base64') === entry.xdr);
      check(
        data.value.accountId.toXdr('base64') ===
          target.accountId.toXdr('base64') && data.value.balance >= 0n,
      );
      capture?.(data.value, Number(identity.protocolVersion), modified);
      results.set(target.address, {
        state: 'present',
        ledger,
        balanceStroops: data.value.balance.toString(),
      });
    }
    // Only a fully validated batch can establish absence.
    for (const address of addresses)
      if (!results.has(address))
        results.set(address, { state: 'absent', ledger });
  } catch (error) {
    const reason =
      error instanceof FailureError ? error.reason : 'invalid-rpc-response';
    for (const address of addresses)
      results.set(address, { state: 'unknown', reason });
  }
  return results;
}
export const accountInspector = {
  valid: validClassicAddress,
  lookup(network: string, addresses: string[], deadline?: AbortSignal) {
    return readAccounts(network, addresses, deadline);
  },
};

export async function sourceEvidence(address: string) {
  const deadline = AbortSignal.timeout(24000);
  let account: xdr.AccountEntry | undefined;
  let protocol: number | undefined;
  let lastModified = 0;
  const observed = (
    await readAccounts(
      'testnet',
      [address],
      deadline,
      (entry, version, modified) => {
        lastModified = modified;
        account = entry;
        protocol = version;
      },
    )
  ).get(address);
  if (!account || observed?.state !== 'present')
    throw new Error('Source account presence unconfirmed.');
  try {
    const latest = await request('getLatestLedger', undefined, deadline);
    check(
      typeof latest.headerXdr === 'string' && latest.headerXdr.length <= 8192,
    );
    // Older RPC versions wrapped the header with its hash.
    let header: xdr.LedgerHeader;
    try {
      header = xdr.LedgerHeader.fromXdr(latest.headerXdr, 'base64');
      check(header.toXdr('base64') === latest.headerXdr);
    } catch {
      const history = xdr.LedgerHeaderHistoryEntry.fromXdr(
        latest.headerXdr,
        'base64',
      );
      check(
        history.toXdr('base64') === latest.headerXdr &&
          Buffer.from(history.hash.toBytes()).toString('hex') === latest.id,
      );
      header = history.header;
    }
    check(
      createHash('sha256').update(header.toXdr()).digest('hex') === latest.id,
    );
    check(
      header.ledgerSeq === observed.ledger &&
        latest.sequence === observed.ledger &&
        String(header.scpValue.closeTime) === latest.closeTime &&
        header.ledgerVersion === latest.protocolVersion &&
        protocol === header.ledgerVersion,
    );
    check(
      account.signers.length === 0 &&
        account.numSubEntries === 0 &&
        account.seqNum >= 0n,
    );
    if (account.ext.type === 'v1') {
      const { liabilities, ext } = account.ext.v1;
      check(liabilities.buying === 0n && liabilities.selling === 0n);
      if (ext.type === 'v2') {
        const v = ext.v2;
        check(
          !v.numSponsored && !v.numSponsoring && !v.signerSponsoringIDs.length,
        );
        if (v.ext.type === 'v3')
          check(
            v.ext.v3.seqLedger <= lastModified &&
              v.ext.v3.seqTime <= header.scpValue.closeTime,
          );
      }
    }
    const [masterWeight, low, medium] = account.thresholds.toBytes();
    return {
      ...observed,
      address,
      sequence: String(account.seqNum),
      masterWeight,
      low,
      medium,
      closeTime: Number(header.scpValue.closeTime),
      baseFeeStroops: String(header.baseFee),
      baseReserveStroops: String(header.baseReserve),
      subentries: 0,
      extraSigners: 0,
      liabilities: '0',
      sponsorship: false,
    };
  } catch {
    throw new Error(
      'Unsupported source configuration or inconsistent ledger header.',
    );
  }
}
