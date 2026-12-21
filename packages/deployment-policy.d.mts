export const paymentDigest: string;
export function checkPaymentIntent(intent: {
  version: string;
  contract: string;
  network: string;
  source: string;
  admin: string;
  amount: string;
  wasmHash: string;
}): void;
export function deploymentProtocol(value: unknown): 27 | 30;
