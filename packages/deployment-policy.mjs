// @ts-check
// Shared by both workspace packages (src and dist). No runtime override.
export const paymentDigest =
  'a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b';

/** @param {{version:string,contract:string,network:string,source:string,admin:string,amount:string,wasmHash:string}} i */
export function checkPaymentIntent(i) {
  if (
    i.version !== 'sr006-1' ||
    i.contract !== 'payment' ||
    i.network !== 'testnet' ||
    i.wasmHash !== paymentDigest ||
    typeof i.source !== 'string' ||
    !/^G[A-Z2-7]{55}$/.test(i.source) ||
    i.admin !== i.source ||
    typeof i.amount !== 'string' ||
    !/^[1-9][0-9]{0,38}$/.test(i.amount) ||
    BigInt(i.amount) >= 1n << 127n
  )
    throw new Error('Unsupported payment release or constructor.');
}

// Operation-specific review, independent of the module's environment metadata.
/** @param {unknown} value */
export function deploymentProtocol(value) {
  if (value === 27 || value === 30) return value;
  throw new Error('Unsupported deployment protocol.');
}
