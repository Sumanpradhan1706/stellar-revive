import { get } from 'node:https';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { it, expect, vi, afterEach } from 'vitest';
import { requestFunding } from './src/index.js';

vi.mock('node:https', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:https')>()),
  get: vi.fn(),
}));
const address = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const call = () =>
  requestFunding('testnet', address, AbortSignal.timeout(75000), true);
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
function reply(statusCode: number, body: string) {
  const response = Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode,
  });
  vi.mocked(get).mockImplementationOnce(((
    _url: URL,
    _opts: unknown,
    callback: (r: Readable) => void,
  ) => {
    callback(response);
    return new EventEmitter();
  }) as unknown as typeof get);
}
it('sends one bounded GET to the fixed endpoint without credentials', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  reply(200, JSON.stringify({ hash: 'a'.repeat(64) }));
  expect(await call()).toBe('acknowledged');
  expect(get).toHaveBeenCalledTimes(1);
  const [url, options] = vi.mocked(get).mock.calls[0]!;
  expect(String(url)).toBe('https://friendbot.stellar.org/?addr=' + address);
  expect(options).toEqual({ agent: false, signal: expect.any(AbortSignal) });
  expect(timeout).toHaveBeenCalledWith(8000);
});
it.each([
  [429, 'rate-limited'],
  [302, 'http-error'],
  [307, 'http-error'],
  [400, 'http-error'],
  [503, 'http-error'],
] as const)('does not retry or follow status %i', async (status, result) => {
  reply(status, 'sensitive');
  expect(await call()).toBe(result);
  expect(get).toHaveBeenCalledTimes(1);
});
it.each([
  '{',
  '{}',
  '{"error":"sensitive"}',
  JSON.stringify({ hash: 'a'.repeat(64), data: 'a'.repeat(65536) }),
])('treats bad response %# as uncertain', async (body) => {
  reply(200, body);
  expect(await call()).toMatch(/^(indeterminate|unrecognized-response)$/);
  expect(get).toHaveBeenCalledTimes(1);
});
it('classifies a transport interruption without leaking or retrying', async () => {
  vi.mocked(get).mockImplementationOnce(() => {
    throw new Error('private');
  });
  expect(await call()).toBe('indeterminate');
  expect(get).toHaveBeenCalledTimes(1);
});
it('handles a deadline during a pending request', async () => {
  const clock = new AbortController();
  vi.mocked(get).mockImplementationOnce(() => {
    clock.abort();
    throw new Error('late');
  });
  expect(await requestFunding('testnet', address, clock.signal, true)).toBe(
    'timeout',
  );
  expect(get).toHaveBeenCalledTimes(1);
});
it('rejects unsupported networks and unsafe addresses before sending', async () => {
  for (const [network, key] of [
    ['mainnet', address],
    ['futurenet', address],
    ['testnet', address + '&addr=x'],
    ['testnet', address.slice(0, -1) + 'A'],
  ] as const)
    await expect(
      requestFunding(network, key, AbortSignal.timeout(500), true),
    ).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});

it('cannot call the exported adapter without explicit confirmation', async () => {
  await expect(
    // @ts-expect-error Simulate an untyped caller omitting authorization.
    requestFunding('testnet', address, AbortSignal.timeout(500)),
  ).rejects.toThrow(/confirmation/);
  expect(get).not.toHaveBeenCalled();
});
it('aborts stalled response consumption without retrying', async () => {
  const clock = new AbortController();
  const stream = Object.assign(
    new Readable({
      read() {
        setImmediate(() => clock.abort());
      },
    }),
    { statusCode: 200 },
  );
  vi.mocked(get).mockImplementationOnce(((
    _url: URL,
    _opts: unknown,
    callback: (r: Readable) => void,
  ) => {
    callback(stream);
    return new EventEmitter();
  }) as unknown as typeof get);
  expect(await requestFunding('testnet', address, clock.signal, true)).toBe(
    'timeout',
  );
  expect(stream.destroyed).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
});
it('counts actual multibyte response bytes', async () => {
  reply(
    200,
    JSON.stringify({
      hash: 'b'.repeat(64),
      detail: String.fromCodePoint(233).repeat(33000),
    }),
  );
  expect(await call()).toBe('indeterminate');
});
