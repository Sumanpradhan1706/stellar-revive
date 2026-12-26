import { deploymentCommands } from './deployment.js';
import { invalidCiInvocation, registerCi } from './ci.js';
import { invalidVerification, registerVerification } from './recover-verify.js';
import { environmentCommands, registerEnvironment } from './environment.js';
import type { ProvisionOptions } from './provision.js';
import type { ProvisionServices } from '@stellar-revive/core';
import { readFileSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { inspectArtifact, loadBlueprint, loadPlan } from '@stellar-revive/core';
import type { checkTestnet } from '@stellar-revive/stellar-adapter';
import type { AccountInspector } from '@stellar-revive/core';
import { inspect } from './inspect.js';
import { transactionCommands } from './transactions.js';
import { creationCommands, type ControlledCreation } from './creation.js';
import type { TransactionAdapter } from '@stellar-revive/core';

const metadata = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };
export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
}
export async function runCli(
  args: string[],
  io: CliIO,
  doctor?: typeof checkTestnet,
  inspector?: AccountInspector,
  services?: ProvisionServices,
  transactionSource?: TransactionAdapter['source'],
  controlled?: ControlledCreation,
): Promise<number> {
  let status = 0;
  if (invalidVerification(args)) {
    io.err('Invalid recover-verify arguments. See command help.\n');
    return 1;
  }
  if (invalidCiInvocation(args)) {
    io.err('Invalid ci-check arguments. See ci-check --help.\n');
    return 1;
  }
  const program = new Command()
    .name('revive')
    .description(
      'StellarRevive: validate and plan blueprints offline, inspect Testnet and guard account and trustline creation.',
    )
    .version(metadata.version);
  program.exitOverride().configureOutput({
    writeOut: io.out,
    writeErr:
      args[0] === 'ci-check'
        ? () => io.err('Invalid ci-check arguments. See ci-check --help.\n')
        : args[0] === 'recover-verify' ||
            environmentCommands.includes(args[0] ?? '')
          ? () => io.err('Invalid environment arguments. See command help.\n')
          : [
                'submit-deployment',
                'reconcile-deployment',
                'plan-deployment',
                'inspect-deployment',
                'prepare-deployment',
                'verify-deployment',
                'prepare-transaction',
                'verify-transaction',
                'submit-transaction',
                'reconcile-transaction',
              ].includes(args[0] ?? '')
            ? () => io.err('Invalid transaction arguments. See command help.\n')
            : io.err,
  });
  registerVerification(program, io, (code) => {
    status = code;
  });
  registerCi(program, io, (code) => {
    status = code;
  });
  registerEnvironment(
    program,
    args,
    io,
    (code) => {
      status = code;
    },
    inspector,
  );
  deploymentCommands(program, io, args, (code) => {
    status = code;
  });
  transactionCommands(program, io, transactionSource);
  creationCommands(
    program,
    io,
    args,
    (code) => {
      status = code;
    },
    controlled,
  );
  program
    .command('validate')
    .description(
      'Validate a version 1 Testnet YAML blueprint (no accounts are created).',
    )
    .argument('<file>', 'Blueprint file path')
    .action(async (file: string) => {
      const blueprint = await loadBlueprint(file);
      io.out(
        `Valid blueprint: ${blueprint.project} (${blueprint.network}, ${blueprint.accounts.length} accounts configured).\n`,
      );
    });
  program
    .command('plan')
    .description('Order desired resources offline without contacting Stellar.')
    .argument('<file>', 'Blueprint file path')
    .option('--json', 'Print a machine-readable plan')
    .action(async (file: string, options: { json?: boolean }) => {
      const plan = await loadPlan(file);
      if (options.json) {
        io.out(JSON.stringify(plan) + '\n');
        return;
      }
      const lines = plan.steps.map(
        (step, i) =>
          String(i + 1).padStart(2, '0') +
          '. ' +
          step.id +
          ' (requires ' +
          (step.dependencies.join(', ') || 'none') +
          ')',
      );
      io.out(
        [
          'StellarRevive — Resource Plan',
          'Project: ' + plan.project,
          'Network: ' + plan.network,
          'Mode: ' + plan.mode,
          'Resources: ' + plan.steps.length,
          ...lines,
          'Dependency validation successful.',
          'No blockchain transactions submitted.',
          '',
        ].join('\n'),
      );
    });
  program
    .command('inspect-artifact')
    .description('Validate and hash one blueprint-relative WASM file offline.')
    .argument('<file>', 'Blueprint file path')
    .requiredOption('--contract <name>', 'Declared contract name', single)
    .option('--json', 'Print a machine-readable report')
    .action(
      async (file: string, options: { contract: string; json?: boolean }) => {
        const step = (await loadPlan(file)).steps.find(
          (s) => s.type === 'contract' && s.config.name === options.contract,
        );
        if (!step || step.type !== 'contract')
          throw new Error('Select a declared contract.');
        const report = await inspectArtifact(
          file,
          step.config.name,
          step.config.wasm,
        );
        io.out(
          (options.json
            ? JSON.stringify(report)
            : [
                report.contract +
                  ' | ' +
                  report.path +
                  ' | ' +
                  report.byteLength +
                  ' bytes',
                'SHA-256 ' + report.sha256,
                'WASM valid | Soroban ' +
                  report.soroban.compatibility +
                  ' | deployability unverified',
              ].join('\n')) + '\n',
        );
      },
    );
  program
    .command('inspect')
    .description(
      'Inspect Testnet accounts, classic assets, trustlines and bound contracts without writes.',
    )
    .argument('<file>', 'Blueprint file path')
    .requiredOption('--bindings <path>', 'Public bindings JSON')
    .option('--json', 'Print a machine-readable report')
    .action(
      async (file: string, options: { bindings: string; json?: boolean }) => {
        const reader =
          inspector ??
          (await import('@stellar-revive/stellar-adapter')).accountInspector;
        status = await inspect(file, options, io, reader);
      },
    );
  function single(value: string, previous?: string) {
    if (previous !== undefined)
      throw new Error('Specify each selection option only once.');
    return value;
  }
  program
    .command('provision-account')
    .description(
      'Preview one Testnet account or explicitly request Friendbot funding.',
    )
    .argument('<file>', 'Blueprint file path')
    .requiredOption('--bindings <path>', 'Public bindings JSON', single)
    .requiredOption(
      '--account <name>',
      'One declared logical account name',
      single,
    )
    .option(
      '--confirm-testnet-funding',
      'Authorize one Testnet funding request for this account',
    )
    .option('--json', 'Print a machine-readable report')
    .action(async (file: string, options: ProvisionOptions) => {
      const { provision } = await import('./provision.js');
      status = await provision(file, options, io, services);
    });
  program
    .command('doctor')
    .description(
      'Check read-only Testnet RPC connectivity, identity and health.',
    )
    .option('--network <network>', 'Supported network: testnet', 'testnet')
    .action(async (options: { network: string }) => {
      const { DoctorError, checkTestnet } =
        await import('@stellar-revive/stellar-adapter');
      if (options.network !== 'testnet')
        throw new DoctorError(
          'unsupported',
          'Only testnet is supported; Mainnet is prohibited.',
        );
      const result = await (doctor ?? checkTestnet)(options.network);
      io.out(
        `Testnet identity verified\nRPC: ${result.endpoint}\nProtocol: ${result.protocolVersion}\nHealth: ${JSON.stringify(result.health)}\n`,
      );
    });
  try {
    await program.parseAsync(args, { from: 'user' });
    return status;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    const category =
      program.args[0] === 'doctor' &&
      error instanceof
        (await import('@stellar-revive/stellar-adapter')).DoctorError
        ? ' [' + error.code + ']'
        : '';
    io.err(
      `Error${category}: ${error instanceof Error ? error.message : 'Unexpected failure'}\n`,
    );
    return 1;
  }
}
