import { afterEach, describe, expect, it, vi } from 'vitest';
import { Networks, rpc } from '@stellar/stellar-sdk';
import { checkTestnet, TESTNET_RPC_URL, type RpcReader } from './src/index.js';
function reader(): RpcReader {
  return {
    getNetwork: vi.fn().mockResolvedValue({
      passphrase: Networks.TESTNET,
      protocolVersion: '25',
    }),
    getHealth: vi.fn().mockResolvedValue({
      status: 'healthy',
      latestLedger: 100,
      oldestLedger: 1,
      ledgerRetentionWindow: 100,
    }),
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('Testnet doctor', () => {
  it('returns health and verified identity', async () => {
    expect(await checkTestnet('testnet', reader())).toMatchObject({
      endpoint: TESTNET_RPC_URL,
      network: 'testnet',
      protocolVersion: '25',
      health: { status: 'healthy', latestLedger: 100 },
    });
  });
  it('uses the SDK read methods by default', async () => {
    const client = reader();
    vi.spyOn(rpc.Server.prototype, 'getNetwork').mockImplementation(
      client.getNetwork,
    );
    vi.spyOn(rpc.Server.prototype, 'getHealth').mockImplementation(
      client.getHealth,
    );
    expect((await checkTestnet()).network).toBe('testnet');
  });
  it('distinguishes RPC failure', async () => {
    const client = reader();
    vi.mocked(client.getNetwork).mockRejectedValue(new Error('offline'));
    await expect(checkTestnet('testnet', client)).rejects.toMatchObject({
      code: 'network',
    });
  });
  it('rejects wrong network before reading health', async () => {
    const client = reader();
    vi.mocked(client.getNetwork).mockResolvedValue({
      passphrase: Networks.PUBLIC,
      protocolVersion: '25',
    });
    await expect(checkTestnet('testnet', client)).rejects.toMatchObject({
      code: 'identity',
    });
    expect(client.getHealth).not.toHaveBeenCalled();
  });
  it('rejects unhealthy nodes', async () => {
    const client = reader();
    vi.mocked(client.getHealth).mockResolvedValue({
      status: 'unhealthy',
    } as unknown as rpc.Api.GetHealthResponse);
    await expect(checkTestnet('testnet', client)).rejects.toMatchObject({
      code: 'health',
    });
  });
  it('handles health request failures', async () => {
    const client = reader();
    vi.mocked(client.getHealth).mockRejectedValue(new Error('offline'));
    await expect(checkTestnet('testnet', client)).rejects.toMatchObject({
      code: 'network',
    });
  });
  it.each(['getNetwork', 'getHealth'] as const)(
    'bounds stalled %s requests',
    async (method) => {
      vi.useFakeTimers();
      const client = reader();
      vi.mocked(client[method]).mockImplementation(
        () => new Promise<never>(() => {}),
      );
      const assertion = expect(
        checkTestnet('testnet', client, 10),
      ).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(10);
      await assertion;
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('classifies SDK timeouts', async () => {
    const client = reader();
    vi.mocked(client.getNetwork).mockRejectedValue(
      Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
    );
    await expect(checkTestnet('testnet', client)).rejects.toMatchObject({
      code: 'timeout',
    });
  });
  it('rejects Mainnet before requests', async () => {
    const client = reader();
    await expect(checkTestnet('mainnet', client)).rejects.toMatchObject({
      code: 'unsupported',
    });
    expect(client.getNetwork).not.toHaveBeenCalled();
  });
  it.each([0, -1, 8001, NaN, 1.5])(
    'rejects invalid timeout %s',
    async (timeout) =>
      expect(checkTestnet('testnet', reader(), timeout)).rejects.toThrow(
        RangeError,
      ),
  );
});
