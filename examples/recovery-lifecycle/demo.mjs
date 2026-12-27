import process from 'node:process';
import console from 'node:console';
import assert from 'node:assert/strict';
import { renderRecovery } from '../../apps/cli/dist/recover-verify.js';
import { expected, lifecycle } from './scenarios.mjs';
async function scenario(name) {
  return (await lifecycle(name))?.report ?? null;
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
