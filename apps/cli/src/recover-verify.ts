import {
  beginRecovery,
  parseCheckpoint,
  verifyRecovery,
  type RecoveryReport,
} from '@stellar-revive/core';
import type { Command } from 'commander';
import type { CliIO } from './cli.js';
import { cell } from './ci.js';
import { readCheckpointFile } from './checkpoint-files.js';

type Format = 'json' | 'markdown' | 'text';
export function renderRecovery(report: RecoveryReport, format: Format) {
  if (!['text', 'markdown', 'json'].includes(format))
    throw Error('Invalid format.');
  const md = format === 'markdown';
  const line = (...parts: string[]) => parts.map(cell).join(' | ');
  const output =
    (format === 'json'
      ? JSON.stringify(report)
      : [
          (md ? '## ' : '') +
            'Recovery verification / ' +
            cell(report.session.project) +
            ' / Testnet',
          line(
            report.session.mode,
            report.simulation,
            report.status,
            'strict ' + report.strictStatus,
          ),
          report.counts.satisfied +
            ' of ' +
            report.counts.total +
            ' objectives satisfied. ' +
            report.counts.review +
            ' require review.',
          '',
          line(
            'Resource',
            'Original',
            'Advice',
            'Simulation',
            'Objective',
            'Observed',
            'Result',
            'Blockers',
            'Review',
          ),
          ...(md ? [Array(9).fill('---').join(' | ')] : []),
          ...report.resources.map((r) =>
            line(
              r.id,
              r.original.classification,
              r.original.action,
              r.transition?.outcome ?? '-',
              r.objective,
              r.post.reason,
              r.result,
              r.blockedBy.join(' ') || '-',
              r.review ? 'yes' : 'no',
            ),
          ),
          '',
          'Advisory only. Zero external writes. Verify provenance independently. Non-atomic observations. Submission history unchecked. No proof of historical state or initialization.',
        ].join('\n')) + '\n';
  if (Buffer.byteLength(output) > 1024 * 1024) throw Error('Report too large.');
  return output;
}
export function invalidVerification(args: string[]) {
  if (
    args[0] !== 'recover-verify' ||
    (args.length === 2 && ['--help', '-h'].includes(args[1]!))
  )
    return false;
  const flags = args
    .slice(1)
    .filter((a) => a.startsWith('-'))
    .map((a) => a.split('=')[0]);
  return (
    flags.some(
      (f) =>
        !['--checkpoint', '--current', '--disrupted', '--format'].includes(f!),
    ) || new Set(flags).size !== flags.length
  );
}
export function registerVerification(
  program: Command,
  io: CliIO,
  status: (n: number) => void,
) {
  program
    .command('recover-verify')
    .description('Verify three Testnet checkpoints offline. No execution.')
    .requiredOption('--checkpoint <path>', 'Baseline checkpoint')
    .requiredOption('--disrupted <path>', 'Disrupted checkpoint')
    .requiredOption('--current <path>', 'Post-recovery checkpoint')
    .option('--format <format>', 'text (default), markdown or json', 'text')
    .action(
      async (o: {
        checkpoint: string;
        disrupted: string;
        current: string;
        format: Format;
      }) => {
        try {
          const { accountInspector } =
            await import('@stellar-revive/stellar-adapter');
          const read = async (path: string) =>
            parseCheckpoint(await readCheckpointFile(path), accountInspector);
          const session = beginRecovery(
            await read(o.checkpoint),
            await read(o.disrupted),
          );
          const report = verifyRecovery(session, await read(o.current));
          io.out(renderRecovery(report, o.format));
          status(report.exitCode);
        } catch {
          io.err(
            'Recovery verification failed. Check options and trusted checkpoint files.\n',
          );
          status(1);
        }
      },
    );
}
