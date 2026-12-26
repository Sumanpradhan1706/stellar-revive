import { describe, it, expect } from 'vitest';
import {
  assessEnvironment,
  createPlan,
  recoveryPlan,
} from '@stellar-revive/core';
import { fixture, scenarios } from '../../../examples/recovery/fixtures.mjs';
import data from '../.generated/market.json';

describe('SR010 evidence parity', () => {
  it.each([...scenarios, 'missing-line'])(
    '%s exactly matches strict Core, recommendations and planner dependencies',
    async (key) => {
      const a = await fixture('baseline'),
        b = await fixture(key),
        c = assessEnvironment(a, b),
        plan = createPlan(b.blueprint),
        advice = recoveryPlan(a, b);
      const d = data.find((x) => x.key === key);
      expect(d).toEqual({
        key,
        network: 'testnet',
        project: c.project,
        status: c.status,
        complete: b.complete,
        observedAt: b.observedAt,
        resources: c.resources.map((r, i) => ({
          ...r,
          dependencies: plan.steps[i].dependencies,
        })),
      });
      expect(d.resources.map((r) => [r.id, r.decision])).toEqual(
        advice.actions.map((a) => [a.id, a.decision]),
      );
      expect(JSON.stringify(d)).not.toMatch(
        /\b[CGS][A-Z2-7]{55}\b|balanceStroops|signature|envelopeXdr/,
      );
    },
  );
});
