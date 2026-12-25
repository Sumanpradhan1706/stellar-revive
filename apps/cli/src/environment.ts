import {
  captureCheckpoint,
  compareCheckpoints,
  recoveryPlan,
  parseCheckpoint,
  parseBlueprint,
  inspectArtifact,
  MAX_BLUEPRINT_BYTES,
  MAX_BINDINGS_BYTES,
  type AccountInspector,
  type Checkpoint,
} from '@stellar-revive/core';
import type { Command } from 'commander';
import type { CliIO } from './cli.js';
import {
  checkpointWriter,
  readCheckpointFile,
  readPublicFile,
} from './checkpoint-files.js';

type Options = {
  checkpoint?: string;
  current?: string;
  bindings?: string;
  out?: string;
  json?: boolean;
};
type Report =
  ReturnType<typeof compareCheckpoints> | ReturnType<typeof recoveryPlan>;
function render(report: Report) {
  const rows: ReadonlyArray<
    | ReturnType<typeof recoveryPlan>['actions'][number]
    | ReturnType<typeof compareCheckpoints>['changes'][number]
  > = 'actions' in report ? report.actions : report.changes;
  return [
    report.project + ' | Testnet | ' + report.mode,
    report.before.observedAt + ' -> ' + report.after.observedAt,
    ...rows.map((r) =>
      [
        r.id,
        r.classification,
        'config ' + r.configuration,
        'ledger ' + r.ledger,
        ...(r.reason !== r.after?.reason ? [r.reason] : []),
        (r.before?.reason ?? 'not configured') +
          ' -> ' +
          (r.after?.reason ?? 'not configured'),
        ...(r.previousTTLExpired ? ['previous TTL elapsed'] : []),
        ...(r.blockedBy.length ? ['blocked by ' + r.blockedBy.join(', ')] : []),
        ...('action' in r ? [r.action, r.decision] : []),
      ].join(' | '),
    ),
    'No reset inferred. No submissions checked. No writes authorized.',
    'Verify identities, checkpoint provenance and outstanding reservations independently.',
    '',
  ].join('\n');
}

async function run(
  mode: string,
  file: string | undefined,
  o: Options,
  io: CliIO,
  inspector?: AccountInspector,
) {
  const offline = o.current !== undefined;
  if (
    offline
      ? file !== undefined || o.bindings !== undefined
      : !file || !o.bindings
  )
    throw new Error();
  const reader =
    inspector ??
    (await import('@stellar-revive/stellar-adapter')).checkpointInspector();
  const read = async (path: string) =>
    parseCheckpoint(await readCheckpointFile(path), reader);
  const previous = o.checkpoint ? await read(o.checkpoint) : undefined;
  let current: Checkpoint;
  if (o.current) current = await read(o.current);
  else {
    if (!file || !o.bindings) throw new Error();
    const blueprint = parseBlueprint(
      await readPublicFile(file, MAX_BLUEPRINT_BYTES),
    );
    if (previous && previous.project !== blueprint.project) throw new Error();
    const bindings = await readPublicFile(o.bindings, MAX_BINDINGS_BYTES);
    const publish = o.out ? await checkpointWriter(o.out) : undefined;
    current = await captureCheckpoint(
      blueprint,
      bindings,
      reader,
      async (name, path) => (await inspectArtifact(file, name, path)).sha256,
    );
    if (publish) await publish(JSON.stringify(current) + '\n');
  }
  if (!previous) {
    io.out(
      o.json
        ? JSON.stringify(current) + '\n'
        : [
            current.project + ' | Testnet | ' + current.observedAt,
            ...current.resources.map((r) => r.id + ' | ' + r.reason),
            (current.complete ? 'Complete' : 'Incomplete') +
              ' checkpoint saved to ' +
              o.out,
            'SHA-256 ' + current.digest,
            'Separate reads are not an atomic snapshot. Verify provenance independently.',
            '',
          ].join('\n'),
    );
    return current.complete ? 0 : 2;
  }
  const report =
    mode === 'diff'
      ? compareCheckpoints(previous, current)
      : recoveryPlan(previous, current);
  io.out(o.json ? JSON.stringify(report) + '\n' : render(report));
  const attention =
    'actions' in report
      ? report.actions.some((a) => a.action !== 'no-action')
      : report.changes.some((c) => c.classification !== 'unchanged');
  return previous.complete && current.complete && !attention ? 0 : 2;
}

export const environmentCommands = ['checkpoint', 'diff', 'recover-plan'];
export function registerEnvironment(
  program: Command,
  args: string[],
  io: CliIO,
  setStatus: (n: number) => void,
  reader?: AccountInspector,
) {
  for (const name of environmentCommands) {
    const command = program
      .command(name)
      .description(
        name === 'checkpoint'
          ? 'Capture public Testnet evidence without transactions.'
          : name === 'diff'
            ? 'Compare environment evidence without writes.'
            : 'Plan advisory recovery reviews without execution.',
      )
      .option('--json', 'Print machine-readable evidence');
    if (name === 'checkpoint')
      command
        .argument('<blueprint>')
        .requiredOption('--bindings <path>', 'Public Testnet bindings')
        .requiredOption('--out <path>', 'New .revive-checkpoints/<name>.json');
    else
      command
        .argument('[blueprint]')
        .option(
          '--bindings <path>',
          'Public Testnet bindings for a current inspection',
        )
        .requiredOption(
          '--checkpoint <path>',
          'Earlier .revive-checkpoints/<name>.json',
        )
        .option(
          '--current <path>',
          'Compare offline with another checkpoint instead of supplying a blueprint and bindings',
        );
    command.action(async (file: string | undefined, options: Options) => {
      try {
        const flags = args
          .filter((a) => a.startsWith('--'))
          .map((a) => a.split('=')[0]);
        if (
          new Set(flags).size !== flags.length ||
          flags.includes('--') ||
          Object.values(options).includes('')
        )
          throw new Error();
        setStatus(await run(name, file, options, io, reader));
      } catch {
        io.err(
          'Environment command failed. Check arguments, Testnet identities, checkpoint integrity and private paths. Use a new output name.\n',
        );
        setStatus(1);
      }
    });
  }
}
