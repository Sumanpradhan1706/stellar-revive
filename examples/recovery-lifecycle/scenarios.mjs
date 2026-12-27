import assert from 'node:assert/strict';
import { parseCheckpoint } from '../../packages/core/dist/index.js';
import { syntheticCursor } from '../../packages/core/dist/recovery-session.js';
import { accountInspector } from '../../packages/stellar-adapter/dist/index.js';
import { world } from './model.mjs';

export const expected = new Map(
  Object.entries({
    healthy: 'verified-synthetic',
    'missing-account': 'verified-synthetic',
    'missing-line': 'verified-synthetic',
    multi: 'verified-synthetic',
    'missing-code': 'verified-synthetic',
    'missing-instance': 'verified-synthetic',
    conflict: 'incomplete',
    'failed-prerequisite': 'failed',
    incomplete: 'incomplete',
    partial: 'incomplete',
    unexpected: 'incomplete',
    'unchanged-unhealthy': 'incomplete',
    interrupted: 'interrupted',
    'false-success': 'failed',
    tampered: 'rejected',
    repeat: 'verified-synthetic',
  }),
);
export async function lifecycle(name) {
  const { model, inspect, disrupt, apply } = world();
  if (name === 'unchanged-unhealthy') model.authorized = false;
  const before = await inspect();
  if (name === 'tampered') {
    assert.throws(() =>
      parseCheckpoint(
        JSON.stringify({ ...before, digest: '0'.repeat(64) }),
        accountInspector,
      ),
    );
    return null;
  }
  disrupt(name === 'repeat' ? 'multi' : name);
  const disrupted = await inspect();
  let latest = disrupted;
  const cursor = syntheticCursor(before, latest);
  while (cursor.next()) {
    const step = cursor.next();
    if (step.state !== 'pending') {
      cursor.advance(step, 'observe', latest);
      continue;
    }
    if (name === 'interrupted' || name === 'failed-prerequisite') {
      cursor.advance(
        step,
        name === 'interrupted' ? 'interrupt' : 'fail',
        latest,
      );
      continue;
    }
    apply(step);
    // Separate, explicit synthetic issuer grant in two fixture configurations.
    if (step.action === 'review-trustline' && name !== 'partial')
      model.authorized = true;
    latest = await inspect();
    cursor.advance(step, 'simulate', latest);
  }
  if (name === 'unexpected') model.code = false;
  if (name === 'false-success') disrupt(name);
  return { before, disrupted, report: cursor.finish(await inspect()) };
}
