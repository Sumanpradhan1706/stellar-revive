import {
  submitDeployment,
  reconcileDeployment,
  artifactDigest,
  deploymentPlan,
  deploymentSource,
  loadPlan,
  parseDeploymentRecord,
  reviewedDeployment,
} from '@stellar-revive/core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import type { CliIO } from './cli.js';
import { readBindings } from './inspect.js';
import {
  checkDeploymentOutput,
  publishDeployment,
  readDeployment,
} from './transactions.js';

interface Options {
  bindings: string;
  intent: string;
  operation?: string;
  out?: string;
  prepared?: string;
  digest?: string;
  signed?: string;
  hash?: string;
  json?: boolean;
}
const now = () => Math.floor(Date.now() / 1000);
function requireValue(value: unknown): asserts value {
  if (!value) throw new Error('Deployment check failed.');
}
const commands = {
  'plan-deployment': 'Resolve payment intent and Testnet address offline.',
  'inspect-deployment': 'Read Testnet source, code and instance availability.',
  'prepare-deployment':
    'Simulate one Testnet upload or creation and save unsigned XDR.',
  'verify-deployment': 'Verify external deployment signature offline.',
};
type Mode = keyof typeof commands;

async function execute(mode: Mode, file: string, o: Options) {
  const adapter = await import('@stellar-revive/stellar-adapter');
  const { intent, bytes, pinned } = await deploymentPlan(
    file,
    await loadPlan(file),
    await readBindings(o.bindings),
    await readBindings(o.intent),
    adapter.validClassicAddress,
    adapter.deploymentAddress,
  );
  if (mode === 'plan-deployment')
    return {
      intent,
      pinned,
      steps: [
        'observe',
        'upload-if-missing',
        'confirm-code',
        'create-if-vacant',
      ],
      execution: false,
    };
  requireValue(pinned);
  if (mode === 'verify-deployment') {
    requireValue(o.prepared && o.signed && o.digest && o.hash);
    const text = await readDeployment(o.prepared, false);
    const record = reviewedDeployment(text, o.digest, o.hash, intent);
    const signed = (await readDeployment(o.signed, true)).replace(/\r?\n$/, '');
    adapter.verifyDeployment(record, bytes, signed);
    requireValue(now() >= record.minTime && now() < record.maxTime);
    return {
      operation: record.operation,
      verified: true,
      hash: record.hash,
      version: record.version,
      execution: false,
    };
  }
  const operation = o.operation;
  if (mode === 'prepare-deployment') {
    requireValue((operation === 'upload' || operation === 'create') && o.out);
    await checkDeploymentOutput(o.out);
  }
  const signal = AbortSignal.timeout(32000);
  const {
    source: raw,
    observation,
    anchor,
  } = await adapter.observeDeployment(intent, signal);
  const minTime = now();
  const source = deploymentSource(intent, raw, minTime);
  const candidate =
    observation.instance === 'occupied'
      ? 'blocked'
      : observation.code === 'active'
        ? 'create'
        : 'upload';
  if (mode === 'inspect-deployment')
    return {
      observation,
      candidate,
      initialization: 'unverified',
      execution: false,
    };
  requireValue(
    o.out &&
      operation === candidate &&
      (operation === 'upload' || operation === 'create') &&
      observation.instance === 'missing',
  );
  const input = {
    version: 'sr006-prepared-3',
    operation,
    intent,
    source,
    observation: { ...observation, instance: 'missing', anchor },
    minTime,
    maxTime: minTime + Number(intent.validitySeconds),
  } as const;
  const assembled = await adapter.simulateDeployment(input, bytes, signal);
  const text = JSON.stringify({ ...input, ...assembled }) + '\n';
  const artifact = parseDeploymentRecord(text);
  signal.throwIfAborted();
  deploymentSource(intent, source, now());
  requireValue(now() >= minTime && now() < artifact.maxTime);
  await publishDeployment(o.out, text);
  return {
    operation,
    hash: artifact.hash,
    version: artifact.version,
    digest: artifactDigest(text),
    maxTime: artifact.maxTime,
    ledger: source.ledger,
    execution: false,
  };
}
export function deploymentCommands(
  program: Command,
  io: CliIO,
  args: string[],
  setStatus: (code: number) => void,
) {
  const submit = program
    .command('submit-deployment')
    .description(
      'Preview one signed Testnet deployment. Live execution is disabled.',
    )
    .argument('<blueprint>')
    .requiredOption('--bindings <file>', 'Public bindings')
    .requiredOption('--intent <file>', 'Pinned payment intent')
    .requiredOption('--network <name>', 'testnet')
    .requiredOption('--operation <kind>', 'upload or create')
    .requiredOption('--prepared <file>', 'Original preparation')
    .requiredOption('--signed <file>', 'External .signed.xdr')
    .requiredOption('--digest <hex>', 'Original file SHA-256')
    .requiredOption('--hash <hex>', 'Reviewed Testnet transaction hash')
    .option(
      '--confirm-testnet-deployment <hex>',
      'Explicit approval hash. Execution remains disabled.',
    )
    .option('--json', 'Compact JSON');
  const reconcile = program
    .command('reconcile-deployment')
    .description('Read Testnet deployment history by recorded hash.')
    .requiredOption('--hash <hex>', 'Recorded Testnet transaction hash')
    .option('--json', 'Compact JSON');
  async function run(command: Command, file?: string) {
    const o = command.opts<Record<string, string>>();
    try {
      const flags = args
        .filter((a) => a.startsWith('--'))
        .map((a) => a.split('=')[0]);
      requireValue(
        args[0] === command.name() &&
          new Set(flags).size === flags.length &&
          command.options
            .filter((opt) => opt.mandatory)
            .every(
              (opt) =>
                Object.hasOwn(o, opt.attributeName()) &&
                command.getOptionValueSource(opt.attributeName()) === 'cli',
            ) &&
          command.options.every(
            (opt) =>
              !Object.hasOwn(o, opt.attributeName()) ||
              flags.includes(opt.long),
          ),
      );
      requireValue(
        Object.hasOwn(o, 'hash') && o.hash && /^[a-f0-9]{64}$/.test(o.hash),
      );
      const git = promisify(execFile);
      await git('git', ['check-ignore', '-q', '--', '.revive/transactions/']);
      requireValue(
        !(await git('git', ['ls-files', '--', '.revive/transactions/'])).stdout,
      );
      const journal = (await import('./journal.js')).transactionJournal();
      const adapter = await import('@stellar-revive/stellar-adapter');
      async function preview() {
        const {
          network,
          operation,
          digest,
          hash,
          bindings,
          intent,
          prepared,
          signed,
        } = o;
        requireValue(
          file &&
            network === 'testnet' &&
            (operation === 'upload' || operation === 'create') &&
            digest &&
            hash &&
            bindings &&
            intent &&
            prepared &&
            signed,
        );
        const confirmed = Object.hasOwn(o, 'confirmTestnetDeployment');
        requireValue(
          confirmed
            ? o.confirmTestnetDeployment === hash
            : !('confirmTestnetDeployment' in o),
        );
        const path = file;
        const selected = { network, operation, digest, hash } as const;
        return submitDeployment(
          selected,
          confirmed ? { ...selected, confirm: true } : undefined,
          {
            journal,
            verifyDeployment: adapter.verifyDeployment,
            recheckDeployment: adapter.recheckDeployment,
            async load() {
              const result = await deploymentPlan(
                path,
                await loadPlan(path),
                await readBindings(bindings!),
                await readBindings(intent!),
                adapter.validClassicAddress,
                adapter.deploymentAddress,
              );
              requireValue(result.pinned);
              return {
                ...result,
                text: await readDeployment(prepared!, false),
                signed: (await readDeployment(signed!, true)).replace(
                  /\r?\n$/,
                  '',
                ),
              };
            },
          },
        );
      }
      const result =
        command === submit
          ? await preview()
          : await reconcileDeployment(o.hash, {
              journal,
              deploymentHistory: adapter.deploymentHistory,
              deploymentEffects: adapter.deploymentEffects,
            });
      setStatus(result.exit);
      io.out(JSON.stringify(result, null, o.json ? undefined : 2) + '\n');
    } catch {
      setStatus(1);
      io.err(
        o.json
          ? '{"state":"rejected","exit":1}\n'
          : 'Deployment rejected. Check authorization, journal and fresh Testnet evidence.\n',
      );
    }
  }
  submit.action((file: string) => run(submit, file));
  reconcile.action(() => run(reconcile));
  for (const [name, description] of Object.entries(commands)) {
    const command = program
      .command(name)
      .description(description)
      .argument('<blueprint>')
      .requiredOption('--bindings <file>', 'Account-only public bindings')
      .requiredOption('--intent <file>', 'Reviewed payment deployment JSON')
      .option('--json', 'Compact JSON');
    if (name === 'prepare-deployment')
      command
        .requiredOption('--operation <kind>', 'upload or create')
        .requiredOption('--out <file>', 'New private .prepared.json');
    if (name === 'verify-deployment')
      command
        .requiredOption('--prepared <file>', 'Original preparation')
        .requiredOption('--digest <hex>', 'Original preparation SHA-256')
        .requiredOption('--hash <hex>', 'Reviewed Testnet transaction hash')
        .requiredOption('--signed <file>', 'External .signed.xdr');
    command.action(async (file: string, o: Options) => {
      try {
        const flags = args
          .filter((x) => x.startsWith('--'))
          .map((x) => x.split('=')[0]);
        requireValue(new Set(flags).size === flags.length);
        const report = await execute(name as Mode, file, o);
        io.out(JSON.stringify(report, null, o.json ? undefined : 2) + '\n');
      } catch {
        throw new Error(
          'Deployment rejected. Check intent, artifact, Testnet evidence, authorization and private file paths.',
        );
      }
    });
  }
}
