import { readFileSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { loadBlueprint } from '@stellar-revive/core';
import { checkTestnet, DoctorError } from '@stellar-revive/stellar-adapter';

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
  doctor: typeof checkTestnet = checkTestnet,
): Promise<number> {
  const program = new Command()
    .name('revive')
    .description(
      'StellarRevive: validate blueprints and inspect Stellar Testnet.',
    )
    .version(metadata.version);
  program
    .exitOverride()
    .configureOutput({ writeOut: io.out, writeErr: io.err });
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
    .command('doctor')
    .description(
      'Check read-only Testnet RPC connectivity, identity and health.',
    )
    .option('--network <network>', 'Supported network: testnet', 'testnet')
    .action(async (options: { network: string }) => {
      if (options.network !== 'testnet')
        throw new DoctorError(
          'unsupported',
          'Only testnet is supported; Mainnet is prohibited.',
        );
      const result = await doctor(options.network);
      io.out(
        `Testnet identity verified\nRPC: ${result.endpoint}\nProtocol: ${result.protocolVersion}\nHealth: ${JSON.stringify(result.health)}\n`,
      );
    });
  try {
    await program.parseAsync(args, { from: 'user' });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    io.err(
      `Error${error instanceof DoctorError ? ` [${error.code}]` : ''}: ${error instanceof Error ? error.message : 'Unexpected failure'}\n`,
    );
    return 1;
  }
}
