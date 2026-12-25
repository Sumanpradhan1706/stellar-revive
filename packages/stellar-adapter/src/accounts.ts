import { deploymentProtocol } from '../../deployment-policy.mjs';
import { decodeLine, lineKey, type LineQuery } from './trustlines.js';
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
async function abortable<T>(work: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  let cancel: () => void;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(new FailureError('rpc-timeout'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    signal.removeEventListener('abort', cancel!);
  }
}
// Keep raw envelopes: SDK 17.5 maps missing/null entries to [].
export async function request(
  method:
    | 'getNetwork'
    | 'getLedgerEntries'
    | 'getLatestLedger'
    | 'simulateTransaction',
  keys?: string[] | string,
  deadline?: AbortSignal,
  authMode?: 'enforce',
) {
  check(
    authMode === undefined ||
      (method === 'simulateTransaction' && authMode === 'enforce'),
  );
  // TypeScript unions do not protect JavaScript callers or the wire method.
  switch (method) {
    case 'getNetwork':
    case 'getLatestLedger':
      check(keys === undefined);
      break;
    case 'getLedgerEntries':
      check(
        Array.isArray(keys) &&
          keys.length > 0 &&
          keys.length <= 100 &&
          keys.every((key) => typeof key === 'string' && key.length > 0),
      );
      break;
    case 'simulateTransaction':
      check(
        typeof keys === 'string' &&
          keys.length > 0 &&
          keys.length <= 512 * 1024,
      );
      break;
    default:
      throw new FailureError('invalid-rpc-response');
  }
  if (deadline?.aborted) throw new FailureError('rpc-timeout');
  const id = randomInt(1, 2147483647);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = deadline ? AbortSignal.any([timeout, deadline]) : timeout;
  try {
    const response = await abortable(
      fetch(TESTNET_RPC_URL, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method,
          params:
            method === 'simulateTransaction'
              ? { transaction: keys, authMode }
              : keys
                ? { keys }
                : {},
        }),
      }),
      signal,
    );
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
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
      method === 'simulateTransaction'
        ? [
            'latestLedger',
            'transactionData',
            'minResourceFee',
            'results',
            'events',
            'stateChanges',
          ]
        : method === 'getNetwork'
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

// The RPC wire format can include LedgerEntry.ext even though SDK 17.5's
// RawLedgerEntryResult does not declare it. Never infer absence from omission.
function sponsorshipOf(entry: Record<string, unknown>) {
  if (!('extXdr' in entry)) return 'unavailable' as const;
  check(typeof entry.extXdr === 'string' && entry.extXdr.length <= 64);
  const ext = xdr.LedgerEntryExt.fromXdr(entry.extXdr, 'base64');
  check(ext.toXdr('base64') === entry.extXdr);
  return ext.type === 'v1' && ext.v1.sponsoringId
    ? ('sponsored' as const)
    : ('unsponsored' as const);
}
export async function ledgerBatch(
  keys: string[],
  deadline?: AbortSignal,
  soroban = false,
) {
  const requested = new Set(keys);
  check(
    keys.length > 0 && keys.length <= 100 && requested.size === keys.length,
  );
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
  const { entries, latestLedger: ledger } = await request(
    'getLedgerEntries',
    keys,
    deadline,
  );
  check(
    typeof ledger === 'number' &&
      Number.isInteger(ledger) &&
      ledger > 0 &&
      ledger <= 4294967295,
  );
  check(Array.isArray(entries) && entries.length <= keys.length);
  const decoded = new Map<
    string,
    {
      data: xdr.LedgerEntryData;
      modified: number;
      liveUntilLedgerSeq: number | null;
      sponsorship: ReturnType<typeof sponsorshipOf>;
    }
  >();
  for (const entry of entries) {
    check(
      object(entry) &&
        Object.keys(entry).every((field) =>
          [
            'key',
            'xdr',
            'extXdr',
            'lastModifiedLedgerSeq',
            'liveUntilLedgerSeq',
          ].includes(field),
        ) &&
        typeof entry.key === 'string' &&
        typeof entry.xdr === 'string' &&
        // Classic account and trustline keys have no contract TTL.
        (!('liveUntilLedgerSeq' in entry) ||
          (soroban
            ? typeof entry.liveUntilLedgerSeq === 'number' &&
              Number.isInteger(entry.liveUntilLedgerSeq) &&
              entry.liveUntilLedgerSeq >= ledger &&
              entry.liveUntilLedgerSeq <= 4294967295
            : entry.liveUntilLedgerSeq === 0)),
    );
    check(requested.has(entry.key) && !decoded.has(entry.key));
    const modified = entry.lastModifiedLedgerSeq;
    check(
      typeof modified === 'number' &&
        Number.isInteger(modified) &&
        modified > 0 &&
        modified <= ledger,
    );
    const data = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');

    check(data.toXdr('base64') === entry.xdr);
    decoded.set(entry.key, {
      data,
      modified,
      liveUntilLedgerSeq:
        typeof entry.liveUntilLedgerSeq === 'number'
          ? entry.liveUntilLedgerSeq
          : null,
      sponsorship: sponsorshipOf(entry),
    });
  }
  return { ledger, decoded, protocol: Number(identity.protocolVersion) };
}

async function readLines(
  network: string,
  queries: LineQuery[],
  signal?: AbortSignal,
  observed?: (protocol: number) => void,
) {
  if (network !== 'testnet' || queries.length > 100)
    throw new Error('Expected up to 100 Testnet trustlines.');
  const requested = new Map<string, LineQuery>();
  const ids = new Set<string>();
  for (const q of queries) {
    if (
      !validClassicAddress(q.holder) ||
      !validClassicAddress(q.issuer) ||
      ids.has(q.id)
    )
      throw new Error('Invalid trustline mapping.');
    const key = lineKey(q);
    if (requested.has(key)) throw new Error('Duplicate classic trustline.');
    requested.set(key, {
      id: q.id,
      holder: q.holder,
      issuer: q.issuer,
      code: q.code,
      assetType: q.assetType,
    });
    ids.add(q.id);
  }
  const results = new Map<
    string,
    | (LineQuery &
        (
          | (ReturnType<typeof decodeLine> & {
              sponsorship: ReturnType<typeof sponsorshipOf>;
            })
          | { state: 'absent'; ledger: number }
        ))
    | Extract<Outcome, { state: 'unknown' }>
  >();
  if (!queries.length) return results;
  try {
    const { ledger, decoded, protocol } = await ledgerBatch(
      [...requested.keys()],
      signal,
    );
    for (const [key, query] of requested) {
      const entry = decoded.get(key);
      results.set(
        query.id,
        entry
          ? {
              ...query,
              ...decodeLine(key, entry.data, ledger, entry.modified),
              sponsorship: entry.sponsorship,
            }
          : { ...query, state: 'absent', ledger },
      );
    }
    observed?.(protocol);
  } catch (error) {
    const reason =
      error instanceof FailureError ? error.reason : 'invalid-rpc-response';
    for (const id of ids) results.set(id, { state: 'unknown', reason });
  }
  return results;
}

async function readAccounts(
  network: string,
  addresses: string[],
  deadline?: AbortSignal,
  capture?: (
    entry: xdr.AccountEntry,
    protocol: number,
    modified: number,
    sponsorship: ReturnType<typeof sponsorshipOf>,
    address: string,
  ) => void,
  line?: LineQuery,
  observed?: (protocol: number) => void,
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
    const requested = new Map(
      addresses.map((address) => {
        const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
        const key = xdr.LedgerKey.account(
          new xdr.LedgerKeyAccount({ accountId }),
        ).toXdr('base64');
        return [key, { address, accountId }] as const;
      }),
    );
    const trustKey = line ? lineKey(line) : undefined;
    const keys = [...requested.keys()];
    if (trustKey) keys.push(trustKey);
    const { ledger, decoded, protocol } = await ledgerBatch(keys, deadline);
    for (const [key, { data, modified, sponsorship }] of decoded) {
      if (key === trustKey) continue;
      const target = requested.get(key)!;
      check(data.type === 'account');
      check(
        data.value.accountId.toXdr('base64') ===
          target.accountId.toXdr('base64') && data.value.balance >= 0n,
      );
      capture?.(data.value, protocol, modified, sponsorship, target.address);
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
    const found = trustKey && decoded.get(trustKey);
    if (trustKey && found) {
      const entry = decodeLine(trustKey, found.data, ledger, found.modified);
      throw new ExistingTrustline(entry.limit);
    }
    observed?.(protocol);
  } catch (error) {
    if (error instanceof ExistingTrustline) throw error;
    const reason =
      error instanceof FailureError ? error.reason : 'invalid-rpc-response';
    for (const address of addresses)
      results.set(address, { state: 'unknown', reason });
  }
  return results;
}
function validContract(address: string) {
  return /^C[A-Z2-7]{55}$/.test(address) && StrKey.isValidContract(address);
}

// Enforce the shared inspection deadline even if a transport ignores abort.
async function contractBatch(key: string, signal: AbortSignal) {
  if (signal.aborted) throw new FailureError('rpc-timeout');
  let abort: () => void;
  const ended = new Promise<never>((_, reject) => {
    abort = () => reject(new FailureError('rpc-timeout'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([ledgerBatch([key], signal, true), ended]);
  } finally {
    signal.removeEventListener('abort', abort!);
  }
}

async function readContract(
  network: string,
  address: string,
  signal: AbortSignal,
  observedProtocol?: (protocol: number) => void,
) {
  if (network !== 'testnet' || !validContract(address))
    throw new Error('Expected a Testnet contract.');
  let instance:
    | {
        ledger: number;
        modified: number;
        liveUntilLedgerSeq: number | null;
        hash: string;
      }
    | undefined;
  try {
    const target = new xdr.LedgerKeyContractData({
      contract: xdr.ScAddress.scAddressTypeContract(
        new xdr.ContractId(StrKey.decodeContract(address)),
      ),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    });
    const key = xdr.LedgerKey.contractData(target).toXdr('base64');
    const first = await contractBatch(key, signal);
    observedProtocol?.(first.protocol);
    const row = first.decoded.get(key);
    if (!row)
      return {
        address,
        kind: 'missing-instance',
        ledger: first.ledger,
      } as const;
    check(row.data.type === 'contractData');
    const value = row.data.value;
    check(
      value.contract.toXdr('base64') === target.contract.toXdr('base64') &&
        value.key.type === 'scvLedgerKeyContractInstance' &&
        value.durability === xdr.ContractDataDurability.persistent &&
        value.val.type === 'scvContractInstance',
    );
    const observed = {
      ledger: first.ledger,
      modified: row.modified,
      liveUntilLedgerSeq: row.liveUntilLedgerSeq,
    };
    const executable = value.val.instance.executable;
    if (executable.type !== 'contractExecutableWasm')
      return {
        address,
        kind: 'unsupported',
        executable: executable.type,
        instance: observed,
      } as const;
    const hash = Buffer.from(executable.wasmHash.toBytes()).toString('hex');
    instance = { ...observed, hash };
    const codeKey = xdr.LedgerKey.contractCode(
      new xdr.LedgerKeyContractCode({ hash: executable.wasmHash }),
    ).toXdr('base64');
    const second = await contractBatch(codeKey, signal);
    check(first.protocol === second.protocol);
    const code = second.decoded.get(codeKey);
    if (!code)
      return {
        address,
        kind: 'missing-code',
        instance,
        codeLedger: second.ledger,
      } as const;
    check(code.data.type === 'contractCode');
    const wasm = code.data.value;
    check(
      Buffer.from(wasm.hash.toBytes()).toString('hex') === hash &&
        wasm.code.length > 0 &&
        wasm.code.length <= 256 * 1024 &&
        createHash('sha256').update(wasm.code).digest('hex') === hash &&
        WebAssembly.validate(Uint8Array.from(wasm.code)),
    );
    return {
      address,
      kind: 'wasm',
      instance,
      code: {
        ledger: second.ledger,
        modified: code.modified,
        liveUntilLedgerSeq: code.liveUntilLedgerSeq,
        hash,
      },
    } as const;
  } catch (error) {
    const reason: Failure =
      error instanceof FailureError ? error.reason : 'invalid-rpc-response';
    return {
      address,
      kind: 'unknown',
      reason,
      ...(instance ? { instance } : {}),
    } as const;
  }
}

export const accountInspector = {
  validContract,
  contract: readContract,
  valid: validClassicAddress,
  trustlines: readLines,
  lookup(network: string, addresses: string[], deadline?: AbortSignal) {
    return readAccounts(network, addresses, deadline);
  },
};

// One instance per capture. Never attach extra fields to legacy inspection
// results or share observations with funding and transaction services.
export function checkpointInspector() {
  const protocols = new Map<string, number>();
  const sequences = new Map<string, string>();
  return {
    ...accountInspector,
    protocols,
    sequences,
    lookup(network: string, addresses: string[], signal?: AbortSignal) {
      return readAccounts(
        network,
        addresses,
        signal,
        (entry, _protocol, _modified, _sponsorship, address) => {
          check(entry.seqNum >= 0n);
          sequences.set(address, entry.seqNum.toString());
        },
        undefined,
        (protocol) => protocols.set('accounts', protocol),
      );
    },
    trustlines(network: string, queries: LineQuery[], signal?: AbortSignal) {
      return readLines(network, queries, signal, (protocol) =>
        protocols.set('lines', protocol),
      );
    },
    contract(network: string, address: string, signal: AbortSignal) {
      return readContract(network, address, signal, (protocol) =>
        protocols.set(address, protocol),
      );
    },
  };
}

export async function sourceEvidence(address: string) {
  return (await observeCreation(address)).source;
}

class ExistingTrustline extends Error {
  constructor(readonly limit: string) {
    super('Existing trustline.');
  }
}
type ObservationReason =
  | Failure
  | 'source-unavailable'
  | 'source-sequence'
  | 'source-authorization'
  | 'balance-reserve'
  | 'destination-unknown'
  | 'ledger-transition'
  | 'ledger-regression'
  | 'issuer-unavailable'
  | 'issuer-policy'
  | 'header-integrity';
class ObservationError extends Error {
  constructor(
    readonly reason: ObservationReason,
    readonly advanced?: Awaited<ReturnType<typeof observeCreation>>,
  ) {
    super('Unsupported source configuration or inconsistent ledger header.');
  }
}
// Only a locally decoded header exactly one ledger ahead carries retry evidence.
export function observationFailure(error: unknown) {
  if (error instanceof ExistingTrustline)
    return { reason: 'trustline-present' as const, observedLimit: error.limit };
  if (error instanceof ObservationError)
    return { reason: error.reason, advanced: error.advanced };
  if (error instanceof FailureError) return { reason: error.reason };
  return undefined;
}

export function validatedHeader(
  latest: Record<string, unknown>,
  protocol: number | undefined,
  deployment: boolean,
  issuerSequenceTime = 0n,
) {
  const integrity = (condition: unknown) => {
    if (!condition) throw new ObservationError('header-integrity');
  };
  check(
    typeof latest.headerXdr === 'string' && latest.headerXdr.length <= 8192,
  );
  // Older RPC versions wrapped the header with its hash.
  let header: xdr.LedgerHeader;
  try {
    header = xdr.LedgerHeader.fromXdr(latest.headerXdr, 'base64');
    integrity(header.toXdr('base64') === latest.headerXdr);
  } catch {
    const history = xdr.LedgerHeaderHistoryEntry.fromXdr(
      latest.headerXdr,
      'base64',
    );
    integrity(
      history.toXdr('base64') === latest.headerXdr &&
        Buffer.from(history.hash.toBytes()).toString('hex') === latest.id,
    );
    header = history.header;
  }
  integrity(
    createHash('sha256').update(header.toXdr()).digest('hex') === latest.id,
  );
  integrity(
    issuerSequenceTime <= header.scpValue.closeTime &&
      header.ledgerSeq === latest.sequence &&
      (String(header.scpValue.closeTime) === latest.closeTime ||
        (typeof latest.closeTime === 'number' &&
          Number.isSafeInteger(latest.closeTime) &&
          BigInt(latest.closeTime) === header.scpValue.closeTime)) &&
      header.ledgerVersion === latest.protocolVersion &&
      protocol === header.ledgerVersion,
  );
  if (deployment) {
    const ext = header.scpValue.ext;
    if (
      ext.type === 'stellarValueSignedMs' ||
      ext.type === 'stellarValueEmptyTxSetMs'
    ) {
      const ms =
        ext.type === 'stellarValueSignedMs'
          ? ext.signedMsValue.closeTimeMs
          : ext.proposedMsValue.closeTimeMs;
      integrity(protocol === 30 && ms / 1000n === header.scpValue.closeTime);
    }
  }

  return header;
}
export async function observeCreation(
  address: string,
  destination?: string,
  signal?: AbortSignal,
  line?: LineQuery,
  deployment = false,
) {
  if (line) check(line.holder === address && line.issuer === destination);
  let issuerFlags: number | undefined;
  let issuerSequenceTime = 0n;
  const timeout = AbortSignal.timeout(24000);
  const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let account: xdr.AccountEntry | undefined;
  let protocol: number | undefined;
  let lastModified = 0;
  const accounts = await readAccounts(
    'testnet',
    destination === undefined ? [address] : [address, destination],
    deadline,
    (entry, version, modified, sponsorship) => {
      if (
        entry.accountId.toXdr('base64') !==
        Keypair.fromPublicKey(address).xdrPublicKey().toXdr('base64')
      ) {
        if (line) {
          check(entry.seqNum >= 0n);
          if (entry.ext.type === 'v1' && entry.ext.v1.ext.type === 'v2') {
            const { ext } = entry.ext.v1.ext.v2;
            if (ext.type === 'v3') {
              check(ext.v3.seqLedger <= modified);
              issuerSequenceTime = ext.v3.seqTime;
            }
          }
          issuerFlags = entry.flags;
        }
        return;
      }
      check(sponsorship !== 'sponsored');
      if (deployment) {
        deploymentProtocol(version);
        // CAP-0033 counts the account itself as two sponsored reserves.
        // Canonical v0 arms have zero sponsorship counters (Core getMinBalance).
        // A missing outer RPC extension alone establishes nothing.
        const outer = entry.ext;
        if (outer.type !== 'v0') {
          check(outer.type === 'v1');
          const inner = outer.v1.ext;
          if (inner.type !== 'v0') {
            check(inner.type === 'v2');
            const v = inner.v2;
            check(v.ext.type === 'v0' || v.ext.type === 'v3');
            check(
              v.numSponsored === 0 &&
                v.numSponsoring === 0 &&
                v.signerSponsoringIDs.length === entry.signers.length &&
                v.signerSponsoringIDs.every((id) => id === null),
            );
          }
        }
      }
      lastModified = modified;
      account = entry;
      protocol = version;
    },
    line,
  );
  const observed = accounts.get(address);
  const target =
    destination === undefined ? undefined : accounts.get(destination);
  if (!account || observed?.state !== 'present')
    throw new ObservationError(
      observed?.state === 'unknown' ? observed.reason : 'source-unavailable',
    );
  if (line) {
    if (target?.state !== 'present' || issuerFlags === undefined)
      throw new ObservationError('issuer-unavailable');
    if (
      issuerFlags > 15 ||
      ((issuerFlags & 8) !== 0 && (issuerFlags & 2) === 0)
    )
      throw new ObservationError('issuer-policy');
  }
  try {
    const latest = await request('getLatestLedger', undefined, deadline);
    const header = validatedHeader(
      latest,
      protocol,
      deployment,
      issuerSequenceTime,
    );
    if (account.signers.length)
      throw new ObservationError('source-authorization');
    if (account.numSubEntries) throw new ObservationError('balance-reserve');
    if (account.seqNum < 0n) throw new ObservationError('source-sequence');
    if (account.ext.type === 'v1') {
      const { liabilities, ext } = account.ext.v1;
      if (liabilities.buying !== 0n || liabilities.selling !== 0n)
        throw new ObservationError('balance-reserve');
      if (ext.type === 'v2') {
        const v = ext.v2;
        if (v.numSponsored || v.numSponsoring || v.signerSponsoringIDs.length)
          throw new ObservationError('balance-reserve');
        if (v.ext.type === 'v3')
          check(
            v.ext.v3.seqLedger <= lastModified &&
              v.ext.v3.seqTime <= header.scpValue.closeTime,
          );
      }
    }
    const [masterWeight, low, medium] = account.thresholds.toBytes();
    if (
      destination !== undefined &&
      (!target ||
        target.state === 'unknown' ||
        target.ledger !== observed.ledger)
    )
      throw new ObservationError('destination-unknown');
    const pair = {
      ...(deployment
        ? {
            deploymentProtocol: deploymentProtocol(protocol),
            accountHash: createHash('sha256')
              .update(account.toXdr())
              .update(String(lastModified))
              .digest('hex'),
          }
        : {}),
      headerHash: String(latest.id),
      previousHash: Buffer.from(header.previousLedgerHash.toBytes()).toString(
        'hex',
      ),
      destination: {
        address: destination,
        state: target?.state,
        ledger: observed.ledger,
      },
      source: {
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
        ...(line
          ? {
              issuerAddress: line.issuer,
              issuerFlags,
              code: line.code,
              assetType: line.assetType,
              lineState: 'absent',
              headerHash: String(latest.id),
            }
          : {}),
      },
    };
    if (header.ledgerSeq < observed.ledger)
      throw new ObservationError('ledger-regression');
    if (header.ledgerSeq !== observed.ledger) {
      if (destination && header.ledgerSeq === observed.ledger + 1)
        throw new ObservationError('ledger-transition', pair);
      throw new ObservationError('header-integrity');
    }
    return pair;
  } catch (error) {
    if (error instanceof ObservationError || error instanceof FailureError)
      throw error;
    throw new ObservationError('header-integrity');
  }
}

export async function trustEvidence(query: LineQuery) {
  return (await observeCreation(query.holder, query.issuer, undefined, query))
    .source;
}
