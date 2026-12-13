import { afterEach, expect, it, vi } from 'vitest';
import { Keypair, Networks, xdr } from '@stellar/stellar-sdk';
import {
  accountInspector as inspector,
  TESTNET_RPC_URL,
  REQUEST_TIMEOUT_MS,
} from './src/index.js';

// Published examples in Stellar's getLedgerEntries reference. No private material.
const a = 'GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO';
const b = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const id = (address: string) => Keypair.fromPublicKey(address).xdrPublicKey();
const key = (address: string) =>
  xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: id(address) }),
  ).toXdr('base64');
function entry(address: string, balance = 9007199254740993n) {
  const account = new xdr.AccountEntry({
    accountId: id(address),
    balance,
    seqNum: 1n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: new Uint8Array(4),
    signers: [],
    ext: xdr.AccountEntryExt.v0(),
  });
  return {
    key: key(address),
    lastModifiedLedgerSeq: 9,
    xdr: xdr.LedgerEntryData.account(account).toXdr('base64'),
  };
}
const response = (result: unknown) =>
  Response.json({ jsonrpc: '2.0', id: 1, result });
function mock(passphrase: string = Networks.TESTNET) {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response({ passphrase, protocolVersion: 30 }));
  vi.stubGlobal('fetch', send);
  return send;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('verifies the network then matches unordered keys and preserves exact stroops', async () => {
  const send = mock().mockResolvedValueOnce(
    response({ entries: [entry(b)], latestLedger: 12 }),
  );
  const result = await inspector.lookup('testnet', [a, b]);
  expect(result.get(b)).toEqual({
    state: 'present',
    ledger: 12,
    balanceStroops: '9007199254740993',
  });
  expect(result.get(a)).toEqual({ state: 'absent', ledger: 12 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(
    send.mock.calls.map(([url, opts]) => {
      expect(url).toBe(TESTNET_RPC_URL);
      expect(opts?.redirect).toBe('error');
      return JSON.parse(String(opts?.body));
    }),
  ).toMatchObject([
    { method: 'getNetwork' },
    { method: 'getLedgerEntries', params: { keys: [key(a), key(b)] } },
  ]);
});
it('accepts explicit empty entries as confirmed absence', async () => {
  mock().mockResolvedValueOnce(response({ entries: [], latestLedger: 9 }));
  expect((await inspector.lookup('testnet', [a])).get(a)).toEqual({
    state: 'absent',
    ledger: 9,
  });
});
it.each([
  {},
  { entries: null },
  { entries: 'bad' },
  { entries: [entry(b)] },
  { entries: [entry(a), entry(a)] },
  { entries: [{ ...entry(b), key: key(a) }] },
  { entries: [entry(a, -1n)] },
  { entries: [{ ...entry(a), xdr: 'bad' }] },
  { entries: [entry(a)], latestLedger: 8 },
  { entries: [], latestLedger: 0 },
])('never infers absence from invalid batch %#', async (data) => {
  mock().mockResolvedValueOnce(response({ latestLedger: 12, ...data }));
  expect((await inspector.lookup('testnet', [a])).get(a)).toEqual({
    state: 'unknown',
    reason: 'invalid-rpc-response',
  });
});
it('discards even matching results if another entry is corrupt', async () => {
  mock().mockResolvedValueOnce(
    response({
      entries: [entry(a), { ...entry(b), xdr: 'bad' }],
      latestLedger: 12,
    }),
  );
  expect(
    [...(await inspector.lookup('testnet', [a, b])).values()].map(
      (r) => r.state,
    ),
  ).toEqual(['unknown', 'unknown']);
});
it('stops before any ledger request after an identity mismatch', async () => {
  const send = mock(Networks.PUBLIC);
  expect((await inspector.lookup('testnet', [a])).get(a)).toMatchObject({
    state: 'unknown',
    reason: 'network-identity-mismatch',
  });
  expect(send).toHaveBeenCalledTimes(1);
});
it('rejects Mainnet, invalid checksums and oversized input before fetch', async () => {
  const send = mock();
  await expect(inspector.lookup('mainnet', [a])).rejects.toThrow();
  await expect(
    inspector.lookup('testnet', [a.slice(0, -1) + 'A']),
  ).rejects.toThrow();
  await expect(
    inspector.lookup('testnet', Array(101).fill(a)),
  ).rejects.toThrow();
  expect((await inspector.lookup('testnet', [])).size).toBe(0);
  expect(send).not.toHaveBeenCalled();
});
it.each(['S', 'M', 'C', 'g'])('rejects non-classic prefix %s', (prefix) =>
  expect(inspector.valid(prefix + a.slice(1))).toBe(false),
);
it('redacts transport errors and RPC errors', async () => {
  for (const send of [
    () => Promise.reject(new Error('sensitive')),
    () =>
      Promise.resolve(
        Response.json({
          id: 1,
          jsonrpc: '2.0',
          error: { message: 'sensitive' },
        }),
      ),
    () => Promise.resolve(new Response(null, { status: 503 })),
  ]) {
    mock().mockImplementationOnce(send);
    expect((await inspector.lookup('testnet', [a])).get(a)).toEqual({
      state: 'unknown',
      reason: 'rpc-unavailable',
    });
  }
});
it('bounds both requests and handles a timed out ledger read', async () => {
  const timer = vi.spyOn(AbortSignal, 'timeout');
  mock().mockRejectedValueOnce(new DOMException('late', 'TimeoutError'));
  expect((await inspector.lookup('testnet', [a])).get(a)).toEqual({
    state: 'unknown',
    reason: 'rpc-timeout',
  });
  expect(timer.mock.calls).toEqual([
    [REQUEST_TIMEOUT_MS],
    [REQUEST_TIMEOUT_MS],
  ]);
});
