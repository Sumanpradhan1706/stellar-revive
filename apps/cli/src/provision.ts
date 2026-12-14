import {
  loadPlan,
  provisionAccount,
  type ProvisionServices,
  type ProvisionResult,
} from '@stellar-revive/core';
import {
  accountInspector,
  requestFunding,
} from '@stellar-revive/stellar-adapter';
import { localAttempts } from './attempts.js';
import { readBindings } from './inspect.js';
import type { CliIO } from './cli.js';

export interface ProvisionOptions {
  bindings: string;
  account: string;
  json?: boolean;
  confirmTestnetFunding?: boolean;
}
function observation(value: ProvisionResult['initial']) {
  if (value.state === 'unknown') return 'unknown (' + value.reason + ')';
  return (
    value.state +
    ' at ledger ' +
    value.ledger +
    (value.state === 'present' ? ' (' + value.balanceStroops + ' stroops)' : '')
  );
}
export async function provision(
  file: string,
  options: ProvisionOptions,
  io: CliIO,
  services?: ProvisionServices,
) {
  const report = await provisionAccount(
    {
      plan: await loadPlan(file),
      bindings: await readBindings(options.bindings),
      account: options.account,
      confirmTestnetFunding: options.confirmTestnetFunding === true,
    },
    services ?? {
      inspector: accountInspector,
      fund: requestFunding,
      attempts: localAttempts(),
    },
  );
  if (options.json) io.out(JSON.stringify(report) + '\n');
  else
    io.out(
      [
        'Project: ' + report.project,
        'Network: ' + report.network,
        'Account: ' + report.id + ' | ' + (report.address ?? 'unbound'),
        'Mode: ' + report.mode,
        'Initial: ' + observation(report.initial),
        ...(report.recheck
          ? ['Before request: ' + observation(report.recheck)]
          : []),
        'Funding requests: ' + report.fundingRequests,
        ...(report.fundingRequests === 1
          ? [
              'Response: ' + report.response,
              'Final: ' + observation(report.final),
            ]
          : []),
        'Result: ' + report.status + ' | ' + report.reason,
        '',
      ].join('\n'),
    );
  if (
    report.status === 'present-after-attempt' &&
    report.response !== 'acknowledged'
  ) {
    io.err(
      'Account present. Funding response uncertain: ' + report.response + '\n',
    );
    return 3;
  }
  if (
    report.status === 'funding-outcome-unknown' ||
    report.status.startsWith('blocked-')
  ) {
    io.err(report.status + ' | ' + report.reason + '\n');
    return report.fundingRequests === 1 ? 3 : 2;
  }
  return 0;
}
