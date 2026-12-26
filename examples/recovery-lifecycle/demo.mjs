import process from 'node:process';
import console from 'node:console';
import assert from 'node:assert/strict';
import { parseCheckpoint } from '../../packages/core/dist/index.js';
import { syntheticCursor } from '../../packages/core/dist/recovery-session.js';
import { accountInspector } from '../../packages/stellar-adapter/dist/index.js';
import { renderRecovery } from '../../apps/cli/dist/recover-verify.js';
import { world } from './model.mjs';

const expected = new Map(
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
async function scenario(name) {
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
  let latest = await inspect();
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
  return cursor.finish(await inspect());
}
const [selected, format] = process.argv.slice(2);
if (
  (selected && !expected.has(selected)) ||
  (format && !['json', 'markdown', 'text'].includes(format))
)
  throw Error('Unknown scenario or format');
for (const name of selected ? [selected] : expected.keys()) {
  const r = await scenario(name);
  assert.equal(r?.simulation ?? 'rejected', expected.get(name));
  if (!r) {
    console.log('tampered / rejected before planning');
    continue;
  }
  assert.equal(r.externalWrites, 0);
  assert.equal(r.exitCode, name === 'healthy' ? 0 : 2);
  if (name === 'repeat')
    assert.equal(JSON.stringify(r), JSON.stringify(await scenario(name)));
  if (name === 'false-success')
    assert(
      r.resources.some(
        (x) => x.transition.outcome === 'simulated' && x.result === 'failed',
      ),
    );
  if (name === 'partial')
    assert(r.resources.some((x) => x.result === 'requires-review'));
  if (format) {
    process.stdout.write(renderRecovery(r, format));
    continue;
  }
  console.log(
    name +
      ' / ' +
      r.simulation +
      ' / ' +
      r.counts.satisfied +
      '/' +
      r.counts.total +
      ' objectives / ' +
      r.status +
      ' / strict ' +
      r.strictStatus,
  );
  if (name === 'multi' || selected) {
    console.log(
      'Synthetic market on Testnet fixtures. Baseline ' +
        r.session.baseline.digest.slice(0, 12) +
        ' -> disruption ' +
        r.session.disrupted.digest.slice(0, 12) +
        ' -> fresh inspection ' +
        r.current.digest.slice(0, 12),
    );
    for (const x of r.resources)
      console.log(
        '  ' +
          [
            x.id,
            x.original.previous,
            x.original.classification,
            x.transition.action,
            x.transition.outcome,
            x.post.current,
            x.result,
            x.post.reason,
          ].join(' / '),
      );
    console.log(
      'Zero external writes. Review balance, sequence, authorization and application state separately.',
    );
  }
}
