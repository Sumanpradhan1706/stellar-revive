import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export const protocols = [27, 30];
export const operations = ['upload', 'create'];
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function bind(bytes, protocol, digest) {
  const evidence = JSON.parse(bytes);
  assert.equal(evidence.protocol, protocol);
  assert.equal(evidence.digest, digest);
  assert(evidence.oneUnitControl);
  for (const op of operations) {
    const { record, enforce, sensitivity } = evidence[op];
    assert(
      record.transactionData &&
        enforce.transactionData &&
        sensitivity.independentEnforce,
    );
  }
  return hash(bytes);
}

export function compare(protocol, report, experimental = false) {
  const rows = report.testResults.flatMap((s) => s.assertionResults);
  const results = {};
  for (const op of operations) {
    const title =
      (experimental ? 'option B ' : 'host evidence ') +
      op +
      ' CLI protocol ' +
      protocol;
    const matches = rows.filter((r) => r.title === title);
    const row = matches.length === 1 ? matches[0] : undefined;
    results[op] =
      row?.status === 'passed'
        ? 'compatible'
        : !experimental &&
            row?.status === 'failed' &&
            row.failureMessages?.some((m) =>
              m.includes(
                'Host resource XDR changed between modes. Preview rejected. Independent review required.',
              ),
            )
          ? 'rejected-unchanged'
          : row?.status === 'failed'
            ? 'failed'
            : 'missing';
  }
  const passed = rows.filter((r) => r.status === 'passed');
  return {
    results,
    exact:
      passed.length === operations.length &&
      Object.values(results).every((v) => v === 'compatible'),
  };
}

export function accepted(status, group = 'comparisons') {
  return protocols.every((p) => {
    const r = status.protocols[p];
    return (
      r?.probe === 'completed' &&
      r.exit === 0 &&
      r[group]?.exit === 0 &&
      r[group].exact &&
      operations.every((op) => r[group].results[op] === 'compatible')
    );
  });
}
