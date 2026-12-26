import {
  assessEnvironment,
  parseCheckpoint,
  type CiReport,
  type CiPolicy,
} from '@stellar-revive/core';
import type { Command } from 'commander';
import type { CliIO } from './cli.js';
import { readCheckpointFile } from './checkpoint-files.js';

type Format = 'text' | 'markdown' | 'json';
type Options = {
  checkpoint: string;
  current: string;
  format?: Format;
  policy?: CiPolicy;
};

// Keep the portable logical ID alphabet. Never put raw syntax, control
// characters or workflow commands into a table, heading or log line.
export function cell(value: string) {
  return value.replace(/::+|[^a-zA-Z0-9 :-]/gu, (token) =>
    Array.from(
      token,
      (c) => ' U+' + c.codePointAt(0)!.toString(16).toUpperCase() + ' ',
    ).join(''),
  );
}

function summary(r: CiReport, markdown: boolean) {
  const header = [
    'Resource',
    'Finding',
    'Configuration',
    'Ledger',
    'Evidence',
    'Blocked by',
    'Review',
  ];
  const line = (cells: string[]) => cells.map(cell).join(' | ');
  return [
    (markdown ? '## ' : '') + 'StellarRevive ' + cell(r.project) + ' / Testnet',
    '',
    cell(r.status) +
      ' — ' +
      cell(r.policy) +
      ' policy — ' +
      cell(r.pipeline) +
      ' (exit ' +
      r.exitCode +
      ')',
    r.counts.attention +
      ' of ' +
      r.counts.total +
      ' resources need attention. ' +
      r.counts.blocked +
      ' blocked by dependencies.',
    'Baseline ' +
      (r.before.complete ? 'complete' : 'incomplete') +
      ', current ' +
      (r.current.complete ? 'complete' : 'incomplete') +
      '.',
    '',
    line(header),
    ...(markdown ? [header.map(() => '---').join(' | ')] : []),
    ...r.resources.map((x) =>
      line([
        x.id,
        x.classification + ' ' + x.reason,
        x.configuration,
        x.ledger,
        (x.previous ?? 'unconfigured') +
          ' to ' +
          (x.current ?? 'unconfigured') +
          (x.previousTTLExpired ? ' previous TTL elapsed' : ''),
        x.blockedBy.join(' ') || '-',
        x.action,
      ]),
    ),
    '',
    'Advisory only. Verify provenance independently. Non-atomic reads. Submission history unchecked. No reset inferred or writes authorized.',
  ].join('\n');
}

export function renderCi(report: CiReport, format: Format) {
  if (format !== 'text' && format !== 'json' && format !== 'markdown')
    throw Error('Invalid report format.');
  const output =
    (format === 'json'
      ? JSON.stringify(report)
      : summary(report, format === 'markdown')) + '\n';
  if (Buffer.byteLength(output) > 1024 * 1024)
    throw Error('CI report too large.');
  return output;
}

// Commander handles required options and unknown flags. Prevent global
// help/version switches from preempting a failed pipeline assessment.
export function invalidCiInvocation(args: string[]) {
  if (args[0] !== 'ci-check') return false;
  if (args.length === 2 && ['-h', '--help'].includes(args[1]!)) return false;
  const flags = args
    .slice(1)
    .filter((s) => s.startsWith('-'))
    .map((s) => s.split('=')[0]!);
  return (
    flags.some(
      (f) => !['--checkpoint', '--current', '--policy', '--format'].includes(f),
    ) || new Set(flags).size !== flags.length
  );
}

export function registerCi(
  program: Command,
  io: CliIO,
  setStatus: (n: number) => void,
) {
  program
    .command('ci-check')
    .description(
      'Assess two validated Testnet checkpoints offline. No recovery execution.',
    )
    .requiredOption('--checkpoint <path>', 'Baseline checkpoint')
    .requiredOption('--current <path>', 'Current checkpoint')
    .option('--policy <policy>', 'strict (default) or advisory')
    .option('--format <format>', 'text (default), json or markdown')
    .action(async (options: Options) => {
      try {
        if (Object.values(options).includes('')) throw Error();
        const { accountInspector } =
          await import('@stellar-revive/stellar-adapter');
        const { valid, validContract } = accountInspector;
        const read = async (path: string) =>
          parseCheckpoint(await readCheckpointFile(path), {
            valid,
            validContract,
          });
        const report = assessEnvironment(
          await read(options.checkpoint),
          await read(options.current),
          options.policy,
        );
        io.out(renderCi(report, options.format ?? 'text'));
        setStatus(report.exitCode);
      } catch {
        io.err(
          'CI assessment failed. Check options and trusted checkpoint files.\n',
        );
        setStatus(1);
      }
    });
}
