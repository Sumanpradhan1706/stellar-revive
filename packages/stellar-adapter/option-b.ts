// Vitest only. No file writer, RPC client, signer or dispatch capability.
import assert from 'node:assert/strict';
import { xdr } from '@stellar/stellar-sdk';
import {
  artifactDigest,
  deploymentSource,
  deploymentText,
  reviewedDeployment,
  type PreparedDeployment,
} from '../core/src/index.js';
import { assembleDeployment, validateDeployment } from './src/deployment.js';

type Draft = Omit<
  PreparedDeployment,
  'transactionData' | 'unsignedXdr' | 'hash'
>;
type Estimate = ReturnType<typeof assembleDeployment>;
type Reply = Record<string, unknown>;

export async function freezeOptionB(
  draft: Draft,
  wasm: Uint8Array,
  recording: Reply,
  enforce: (
    phase: 'candidate' | 'stability',
    tx: Readonly<Estimate>,
    mode: 'enforce',
  ) => Promise<Reply>,
  now = () => Math.floor(Date.now() / 1000),
) {
  const input = structuredClone(draft);
  const bytes = Uint8Array.from(wasm);
  function fresh() {
    const time = now();
    assert(
      time >= input.minTime && time < input.maxTime,
      'Expired or premature preparation',
    );
    deploymentSource(input.intent, input.source, time);
    assert.deepEqual(input, draft);
    assert.deepEqual(bytes, Uint8Array.from(wasm));
  }
  function assemble(reply: Reply) {
    fresh();
    // Always start from the base inclusion fee, never the assembled total.
    const estimate = assembleDeployment(input, bytes, reply);
    assert.equal(
      xdr.SorobanTransactionData.fromXdr(estimate.transactionData, 'base64').ext
        .type,
      'v0',
    );
    const full = { ...input, ...estimate };
    validateDeployment(full);
    const text = deploymentText(full);
    const digest = artifactDigest(text);
    assert.deepEqual(
      reviewedDeployment(text, digest, estimate.hash, input.intent),
      full,
    );
    return { estimate: Object.freeze(estimate), text, digest };
  }
  const effects = (r: Reply) => [r.results, r.events, r.stateChanges];
  const original = structuredClone(effects(recording));
  const preliminary = assemble(recording);
  const candidate = await enforce('candidate', preliminary.estimate, 'enforce');
  assert.deepEqual(effects(candidate), original);
  const final = assemble(candidate);
  const repeated = await enforce('stability', final.estimate, 'enforce');
  assert.deepEqual(effects(repeated), original);
  assert.deepEqual(assemble(repeated), final, 'Unstable enforcement');
  return final;
}
