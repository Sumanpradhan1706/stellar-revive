import { Networks, rpc } from '@stellar/stellar-sdk';

import { TESTNET_RPC_URL, REQUEST_TIMEOUT_MS } from './network.js';
export { TESTNET_RPC_URL, REQUEST_TIMEOUT_MS };
export {
  accountInspector,
  checkpointInspector,
  validClassicAddress,
  trustEvidence,
} from './accounts.js';
export class DoctorError extends Error {
  constructor(
    public readonly code:
      'network' | 'identity' | 'timeout' | 'health' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}
export type RpcReader = Pick<rpc.Server, 'getNetwork' | 'getHealth'>;
export interface DoctorReport {
  endpoint: string;
  network: 'testnet';
  protocolVersion: string;
  health: rpc.Api.GetHealthResponse;
}

async function bounded<T>(
  request: () => Promise<T>,
  milliseconds: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new DoctorError(
                'timeout',
                `RPC request timed out after ${milliseconds} ms.`,
              ),
            ),
          milliseconds,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkTestnet(
  network: string = 'testnet',
  client?: RpcReader,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<DoctorReport> {
  if (network !== 'testnet')
    throw new DoctorError(
      'unsupported',
      'Only testnet is supported; Mainnet is prohibited.',
    );
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > REQUEST_TIMEOUT_MS
  )
    throw new RangeError('Timeout must be an integer between 1 and 8000 ms.');
  const server =
    client ?? new rpc.Server(TESTNET_RPC_URL, { timeout: timeoutMs });
  try {
    const identity = await bounded(() => server.getNetwork(), timeoutMs);
    if (identity.passphrase !== Networks.TESTNET)
      throw new DoctorError(
        'identity',
        'Network identity mismatch: RPC did not report the expected Testnet passphrase.',
      );
    const health = await bounded(() => server.getHealth(), timeoutMs);
    if (health.status !== 'healthy')
      throw new DoctorError('health', 'RPC reports an unhealthy node.');
    return {
      endpoint: TESTNET_RPC_URL,
      network: 'testnet',
      protocolVersion: String(identity.protocolVersion),
      health,
    };
  } catch (error) {
    if (error instanceof DoctorError) throw error;
    const code = (error as { code?: string } | null)?.code;
    if (
      code === 'ETIMEDOUT' ||
      code === 'ECONNABORTED' ||
      (error instanceof Error && /timeout|timed out/i.test(error.message))
    )
      throw new DoctorError(
        'timeout',
        `RPC request timed out after ${timeoutMs} ms.`,
      );
    throw new DoctorError(
      'network',
      'Testnet RPC request failed. Check connectivity and retry.',
    );
  }
}

export { requestFunding } from './friendbot.js';
export { transactionAdapter } from './transaction.js';
export { deploymentHistory } from './deployment-execution.js';
export { creationGateway } from './creation.js';
export { lifecycleTransport, type RpcExchange } from './lifecycle.js';
export {
  recheckDeployment,
  deploymentEffects,
  deploymentAddress,
  observeDeployment,
  simulateDeployment,
  verifyDeployment,
} from './deployment.js';
