import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import {
  artifactDigest,
  loadPlan,
  reconcileCreation,
  submitCreation,
  type CreationReport,
  type CreationServices,
} from '@stellar-revive/core';
import type { RpcExchange } from '@stellar-revive/stellar-adapter';
import type { CliIO } from './cli.js';
import { readBindings } from './inspect.js';
import { fileProvider, readPrepared } from './transactions.js';

export type ControlledCreation = Pick<
  CreationServices,
  'observe' | 'destination' | 'trustlines' | 'observationFailure'
> & { exchange: RpcExchange };
async function services(
  controlled?: ControlledCreation,
  writeEnabled = false,
): Promise<CreationServices> {
  const git = promisify(execFile);
  await git('git', ['check-ignore', '-q', '--', '.revive/transactions/']);
  const tracked = await git('git', ['ls-files', '--', '.revive/transactions/']);
  if (tracked.stdout) throw new Error();
  const { transactionJournal } = await import('./journal.js');
  const {
    transactionAdapter: adapter,
    lifecycleTransport,
    creationGateway,
  } = await import('@stellar-revive/stellar-adapter');
  const journal = transactionJournal();
  if (controlled === undefined) {
    const { request } = await import('node:https');
    let available = writeEnabled;
    return {
      adapter,
      journal,
      ...creationGateway((method, url, options, receive) => {
        if (method === 'sendTransaction') {
          if (!available) throw new Error();
          available = false;
        }
        return request(url, options, receive);
      }),
    };
  }
  const rpc = lifecycleTransport(controlled.exchange);
  return {
    adapter,
    journal,
    ...(controlled.trustlines ? { trustlines: controlled.trustlines } : {}),
    ...(controlled.observationFailure
      ? { observationFailure: controlled.observationFailure }
      : {}),
    observe: controlled.observe,
    destination: controlled.destination,
    history: rpc.history,
    dispatch: (p, signed, _approval, record, signal) =>
      rpc.send(signed, p.hash, signal, record),
  };
}
function once(value: string, previous?: string) {
  if (previous !== undefined) throw new Error('Duplicate option.');
  return value;
}
type Options = {
  digest: string;
  signed: string;
  bindings: string;
  blueprint: string;
  expectedHash?: string;
  confirmTestnetSubmission?: boolean;
};
export function creationCommands(
  program: Command,
  io: CliIO,
  args: string[],
  setStatus: (code: number) => void,
  controlled?: ControlledCreation,
) {
  const json = args.includes('--json');
  const invalid: CreationReport = {
    exit: 1,
    state: 'invalid-input',
    hash: '',
    requests: 0,
  };
  function output(report: CreationReport, mode: string) {
    setStatus(report.exit);
    const result = { network: 'testnet', mode, ...report };
    io.out(
      json
        ? JSON.stringify(result) + '\n'
        : Object.entries(result)
            .map(([k, v]) => k + ': ' + v)
            .join('\n') + '\n',
    );
  }
  const duplicate = (flag: string) => args.filter((a) => a === flag).length > 1;
  program
    .command('submit-transaction')
    .description(
      'Preview a signed CreateAccount or ChangeTrust, or explicitly authorize one Testnet submission.',
    )
    .argument('<prepared-file>')
    .requiredOption('--signed <path>', 'Ignored signed file', once)
    .requiredOption(
      '--digest <sha256>',
      'Original independent artifact digest',
      once,
    )
    .requiredOption('--blueprint <path>', 'Reviewed blueprint', once)
    .requiredOption('--bindings <path>', 'Matching public identities', once)
    .option('--confirm-testnet-submission', 'Authorize exactly this submission')
    .option('--expected-hash <hash>', 'Reviewed Testnet transaction hash', once)
    .option('--json', 'Machine readable output')
    .action(async (file: string, o: Options) => {
      const confirmed =
        Object.hasOwn(o, 'confirmTestnetSubmission') &&
        o.confirmTestnetSubmission === true;
      const mode = confirmed ? 'execution' : 'preview';
      if (
        duplicate('--json') ||
        duplicate('--confirm-testnet-submission') ||
        confirmed !== args.includes('--confirm-testnet-submission') ||
        confirmed !== Object.hasOwn(o, 'expectedHash')
      )
        return output(invalid, mode);
      let input;
      try {
        const artifact = await readPrepared(file);
        if (artifactDigest(artifact) !== o.digest) throw new Error();
        input = {
          artifact,
          digest: o.digest,
          signed: await fileProvider(o.signed).readSigned(),
          plan: await loadPlan(o.blueprint),
          bindings: await readBindings(o.bindings),
        };
      } catch {
        return output(invalid, mode);
      }
      let s;
      try {
        s = await services(controlled, confirmed);
      } catch {
        return output(
          {
            ...invalid,
            state: 'unsafe-journal',
            stage: 'reservation',
            reason: 'reservation-integrity',
            exit: 2,
          },
          mode,
        );
      }
      const report = await submitCreation(
        input,
        confirmed
          ? {
              network: 'testnet',
              submit: true,
              hash: o.expectedHash!,
              digest: o.digest,
            }
          : undefined,
        s,
      );
      output(report, mode);
    });
  program
    .command('reconcile-transaction')
    .description('Check a recorded hash without sending a transaction.')
    .requiredOption('--hash <hash>', 'Recorded Testnet hash', once)
    .option('--json', 'Machine readable output')
    .action(async (o: { hash: string }) => {
      if (duplicate('--json') || !/^[a-f0-9]{64}$/.test(o.hash))
        return output(invalid, 'reconciliation');
      let s;
      try {
        s = await services(controlled);
      } catch {
        return output(
          {
            ...invalid,
            state: 'unsafe-journal',
            stage: 'reservation',
            reason: 'reservation-integrity',
            exit: 3,
          },
          'reconciliation',
        );
      }
      output(await reconcileCreation(o.hash, s), 'reconciliation');
    });
}
