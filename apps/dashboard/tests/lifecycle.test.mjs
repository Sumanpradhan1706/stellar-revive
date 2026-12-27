import { it, expect } from 'vitest';
import {
  assessEnvironment,
  recoveryPlan,
  createPlan,
} from '@stellar-revive/core';
import {
  expected,
  lifecycle,
} from '../../../examples/recovery-lifecycle/scenarios.mjs';
import { fixture, scenarios } from '../../../examples/recovery/fixtures.mjs';
import data from '../.generated/recovery.json';
import market from '../.generated/market.json';

function compare(pair, a, b) {
  const verdict = assessEnvironment(a, b);
  const steps = createPlan(b.blueprint).steps,
    advice = recoveryPlan(a, b).actions;
  expect(pair.resources.map((i) => data.rows[i])).toEqual(
    verdict.resources.map((r, i) => ({
      ...r,
      dependencies: steps[i].dependencies,
      preconditions: advice[i].preconditions,
    })),
  );
  expect(pair.status).toBe(verdict.status);
  for (const [c, summary, count] of [
    [a, pair.baseline, assessEnvironment(a, a).counts.attention],
    [b, pair.current, verdict.counts.attention],
  ]) {
    const shop = c.samples.find((s) => s.type === 'contract').result;
    expect(summary).toEqual({
      complete: c.complete,
      observedAt: c.observedAt,
      attention: count,
      instanceTTL: shop.instance?.liveUntilLedgerSeq ?? null,
      codeTTL: shop.code?.liveUntilLedgerSeq ?? null,
    });
  }
}
it('preserves the complete ordered Market comparison set including TTL evidence', async () => {
  const a = await fixture('baseline');
  expect(data.market.map((x) => x.key)).toEqual([...scenarios, 'missing-line']);
  for (const [i, pair] of data.market.entries()) {
    compare(pair, a, await fixture(pair.key));
    expect(pair.resources.map((k) => data.rows[k].id)).toEqual(
      market[i].resources.map((r) => r.id),
    );
  }
  expect(data.labs.map((l) => l.key)).toEqual([...expected.keys()]);
  expect(JSON.stringify(data)).not.toMatch(
    /\b[SGC][A-Z2-7]{55}\b|signature|envelopeXdr|balanceStroops/,
  );
});
it.each([...expected.keys()])(
  'matches SR-009 %s including fresh evidence and transition order',
  async (key) => {
    const lab = data.labs.find((l) => l.key === key),
      run = await lifecycle(key);
    expect(lab.simulation).toBe(expected.get(key));
    if (!run) {
      expect(lab).toEqual({
        key: 'tampered',
        simulation: 'rejected',
        evidence: null,
      });
      return;
    }
    const { report, before, disrupted } = run;
    const { counts, status, strictStatus, current } = report;
    compare(lab.evidence.pair, before, disrupted);
    expect(lab.evidence).toMatchObject({
      counts,
      status,
      strictStatus,
      complete: current.complete,
      observedAt: current.observedAt,
    });
    expect(
      lab.evidence.results.map(({ post, ...item }) => ({
        ...item,
        post: data.rows[post],
      })),
    ).toEqual(
      report.resources.map(
        (
          {
            id,
            objective,
            result,
            blockedBy,
            review,
            newFinding,
            transition,
            post,
          },
          i,
        ) => ({
          id,
          objective,
          result,
          blockedBy,
          review,
          newFinding,
          transition,
          post: {
            ...post,
            dependencies: report.session.steps[i].dependencies,
            preconditions: [],
          },
        }),
      ),
    );
    expect(report.externalWrites).toBe(0);
  },
);
