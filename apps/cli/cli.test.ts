import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from './src/cli.js';
import {
  DoctorError,
  type checkTestnet,
} from '@stellar-revive/stellar-adapter';
const io = () => ({ out: vi.fn(), err: vi.fn() });
describe('CLI', () => {
  it.each([
    ['--help'],
    ['--version'],
    ['validate', 'examples/minimal/revive.yaml'],
  ])('succeeds for %j', async (...args) => {
    const output = io();
    expect(await runCli(args, output)).toBe(0);
    expect(output.out).toHaveBeenCalled();
    expect(output.err).not.toHaveBeenCalled();
  });
  it.each([
    ['validate', 'missing-sr001.yaml'],
    ['validate'],
    ['deploy'],
    ['doctor', '--network', 'mainnet'],
  ])('fails for %j', async (...args) => {
    const output = io();
    expect(await runCli(args, output)).not.toBe(0);
    expect(output.err).toHaveBeenCalled();
  });
  it('prints mocked doctor success', async () => {
    const doctor = vi.fn<typeof checkTestnet>().mockResolvedValue({
      endpoint: 'mock',
      network: 'testnet',
      protocolVersion: '25',
      health: {
        status: 'healthy',
        latestLedger: 100,
        oldestLedger: 1,
        ledgerRetentionWindow: 100,
      },
    });
    const output = io();
    expect(await runCli(['doctor'], output, doctor)).toBe(0);
    expect(output.out).toHaveBeenCalledWith(
      expect.stringContaining('identity verified'),
    );
  });
  it.each(['network', 'identity', 'timeout'] as const)(
    'returns failure for doctor %s',
    async (code) => {
      const doctor = vi
        .fn<typeof checkTestnet>()
        .mockRejectedValue(new DoctorError(code, 'Controlled failure'));
      expect(await runCli(['doctor'], io(), doctor)).toBe(1);
    },
  );
  it('sets actual process exit codes and supports paths with spaces', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'revive test '));
    try {
      const file = join(directory, 'blueprint file.yaml');
      await writeFile(
        file,
        'version: 1\nproject: demo\nnetwork: testnet\naccounts: [{name: admin}]',
      );
      const run = (...args: string[]) =>
        spawnSync(process.execPath, ['apps/cli/dist/index.js', ...args], {
          encoding: 'utf8',
        });
      expect(run('validate', file).status).toBe(0);
      await writeFile(file, 'version: 99');
      const invalid = run('validate', file);
      expect(invalid.status).toBe(1);
      expect(invalid.stderr).toContain('Invalid blueprint');
      expect(run('validate', join(directory, 'missing.yaml')).status).toBe(1);
      expect(run('--version').stdout.trim()).toBe('0.1.0');
      expect(run('doctor', '--network', 'mainnet').status).toBe(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
