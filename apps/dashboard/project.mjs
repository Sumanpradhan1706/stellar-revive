import assert from 'node:assert/strict';
import { assessEnvironment, recoveryPlan } from '@stellar-revive/core';
import {
  expected,
  lifecycle,
} from '../../examples/recovery-lifecycle/scenarios.mjs';

// Intern repeated public rows across scenarios without exposing raw samples.
export async function project(baseline, capture, demos) {
  const rows = [],
    index = new Map();
  function row(value) {
    const key = JSON.stringify(value);
    if (!index.has(key)) {
      index.set(key, rows.length);
      rows.push(value);
    }
    return index.get(key);
  }
  function summary(checkpoint) {
    const self = assessEnvironment(checkpoint, checkpoint);
    const contract = checkpoint.samples.find(
      (s) => s.type === 'contract',
    ).result;
    return {
      observedAt: checkpoint.observedAt,
      complete: checkpoint.complete,
      attention: self.counts.attention,
      instanceTTL: contract.instance?.liveUntilLedgerSeq ?? null,
      codeTTL: contract.code?.liveUntilLedgerSeq ?? null,
    };
  }
  function comparison(before, current) {
    const strict = assessEnvironment(before, current);
    const plan = recoveryPlan(before, current);
    assert.equal(plan.executable, false);
    const resources = strict.resources.map((r, i) => {
      const step = plan.actions[i];
      assert.equal(r.id, step.id);
      return row({
        ...r,
        dependencies: step.dependencies,
        preconditions: step.preconditions,
      });
    });
    return {
      baseline: summary(before),
      current: { ...summary(current), attention: strict.counts.attention },
      status: strict.status,
      resources,
    };
  }
  const market = [];
  for (const demo of demos) {
    const pair = comparison(baseline, await capture(demo.key));
    assert.deepEqual(
      pair.resources.map((i) => {
        const r = { ...rows[i] };
        delete r.preconditions;
        return r;
      }),
      demo.resources,
    );
    market.push({ key: demo.key, ...pair });
  }
  const labs = [];
  for (const [key, outcome] of expected) {
    const run = await lifecycle(key);
    if (!run) {
      assert.equal(key, 'tampered');
      labs.push({ key, simulation: 'rejected', evidence: null });
      continue;
    }
    const { before, disrupted, report } = run;
    const { simulation, counts, status, strictStatus, current } = report;
    assert.equal(simulation, outcome);
    assert.equal(report.externalWrites, 0);
    const pair = comparison(before, disrupted);
    const results = report.resources.map(
      (
        {
          original,
          post,
          transition,
          id,
          objective,
          result,
          blockedBy,
          review,
          newFinding,
        },
        i,
      ) => {
        const step = report.session.steps[i];
        assert.deepEqual(
          {
            ...original,
            dependencies: step.dependencies,
            preconditions: step.preconditions,
          },
          rows[pair.resources[i]],
        );
        return {
          id,
          objective,
          result,
          blockedBy,
          review,
          newFinding,
          transition,
          post: row({
            ...post,
            dependencies: step.dependencies,
            preconditions: [],
          }),
        };
      },
    );
    labs.push({
      key,
      simulation,
      evidence: {
        pair,
        counts,
        status,
        strictStatus,
        observedAt: current.observedAt,
        complete: current.complete,
        results,
      },
    });
  }
  return { version: 'market-recovery-1', rows, market, labs };
}
