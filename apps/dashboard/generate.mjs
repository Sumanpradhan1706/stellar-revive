import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import {
  assessEnvironment,
  recoveryPlan,
  parseCheckpoint,
} from '@stellar-revive/core';
import { accountInspector } from '@stellar-revive/stellar-adapter';
import { fixture, scenarios } from '../../examples/recovery/fixtures.mjs';

const capture = async (key) =>
  parseCheckpoint(JSON.stringify(await fixture(key)), accountInspector);
const baseline = await capture('baseline');
const demos = [];
for (const key of [...scenarios, 'missing-line']) {
  const current = await capture(key);
  const assessment = assessEnvironment(baseline, current);
  const plan = recoveryPlan(baseline, current);
  if (
    assessment.network !== 'testnet' ||
    assessment.executable ||
    assessment.policy !== 'strict' ||
    assessment.version !== 'sr008-ci-report-1'
  )
    throw Error('Unexpected assessment');
  const resources = assessment.resources.map((row, index) => {
    const step = plan.actions[index];
    if (step.id !== row.id || step.action !== row.action)
      throw Error('Plan mismatch');
    return { ...row, dependencies: step.dependencies };
  });
  demos.push({
    key,
    project: assessment.project,
    network: assessment.network,
    status: assessment.status,
    complete: assessment.current.complete,
    observedAt: assessment.current.observedAt,
    resources,
  });
}
// Pin the complete reviewed strict projection, including planner order.
const canonical = JSON.stringify(demos);
const bytes = canonical + '\n';
if (
  createHash('sha256').update(bytes).digest('hex') !==
  '36d41d08cf13e303fbebd809ca75b7a28b4bdf23245e95956ad95474e4257133'
)
  throw Error(
    'Market projection changed. Review Core evidence before updating the pin.',
  );
await mkdir(new URL('./.generated/', import.meta.url), { recursive: true });
await writeFile(new URL('./.generated/market.json', import.meta.url), bytes);
await writeFile(
  new URL('./.generated/reference.json', import.meta.url),
  JSON.stringify({ canonical }) + '\n',
);
