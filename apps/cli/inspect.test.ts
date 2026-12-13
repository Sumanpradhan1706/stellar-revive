import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runCli } from './src/cli.js';
import { validClassicAddress } from '@stellar-revive/stellar-adapter';
import type { AccountResult } from '@stellar-revive/core';
const file = 'examples/payment-demo/revive.yaml';
const bindings = 'examples/payment-demo/bindings.json';
const command = (path: string, ...args: string[]) => [
  'inspect',
  file,
  '--bindings',
  path,
  ...args,
];
const run = (...args: string[]) =>
  spawnSync(process.execPath, ['apps/cli/dist/index.js', ...args], {
    encoding: 'utf8',
  });
it('renders the public example without network calls or JSON banners', () => {
  const human = run(...command(bindings));
  expect(human.status).toBe(0);
  expect(human.stdout).toContain('No blockchain writes performed.');
  expect(human.stdout).toContain('blocked by account:issuer');
  const json = run(...command(bindings, '--json'));
  expect(json.status).toBe(0);
  expect(json.stderr).toBe('');
  expect(JSON.parse(json.stdout).summary).toMatchObject({
    unknown: 3,
    'not-inspected': 3,
  });
});
it('reports missing and invalid bindings with empty stdout', () => {
  for (const path of [file, 'missing-bindings.json']) {
    const r = run(...command(path, '--json'));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/bindings/i);
  }
});
it('keeps invalid checksums, seed-like and unsupported inputs out of errors and RPC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bindings test '));
  try {
    const path = join(dir, 'public data.json');
    const lookup = vi.fn();
    for (const address of ['G', 'S', 'M', 'C'].map((p) => p + 'A'.repeat(55))) {
      await writeFile(
        path,
        JSON.stringify({
          version: 1,
          project: 'stellar-payment-demo',
          network: 'testnet',
          accounts: { admin: address },
        }),
      );
      const io = { out: vi.fn(), err: vi.fn() };
      expect(
        await runCli(command(path, '--json'), io, undefined, {
          valid: validClassicAddress,
          lookup,
        }),
      ).toBe(1);
      expect(io.out).not.toHaveBeenCalled();
      expect(io.err.mock.calls[0]?.[0]).not.toContain(address);
    }
    expect(lookup).not.toHaveBeenCalled();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it.each([
  ['network-identity-mismatch', 1],
  ['rpc-unavailable', 2],
  ['rpc-timeout', 2],
  ['invalid-rpc-response', 2],
  ['absent', 0],
] as const)('reports %s and returns %i', async (reason, code) => {
  const dir = await mkdtemp(join(tmpdir(), 'inspect '));
  try {
    const path = join(dir, 'bindings.json');
    const address = 'GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO';
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        project: 'stellar-payment-demo',
        network: 'testnet',
        accounts: { admin: address },
      }),
    );
    const result: AccountResult =
      reason === 'absent'
        ? { state: 'absent', ledger: 12 }
        : { state: 'unknown', reason };
    const io = { out: vi.fn(), err: vi.fn() };
    const lookup = vi.fn(async () => new Map([[address, result]]));
    expect(
      await runCli(command(path, '--json'), io, undefined, {
        valid: validClassicAddress,
        lookup,
      }),
    ).toBe(code);
    expect(lookup).toHaveBeenCalledWith('testnet', [address]);
    expect(JSON.parse(io.out.mock.calls[0]?.[0]).resources[0].state).toBe(
      code ? 'unknown' : 'absent',
    );
    expect(io.err).toHaveBeenCalledTimes(code ? 1 : 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('keeps planning independent of the inspector', async () => {
  const lookup = vi.fn();
  expect(
    await runCli(
      ['plan', file, '--json'],
      { out: vi.fn(), err: vi.fn() },
      undefined,
      { valid: validClassicAddress, lookup },
    ),
  ).toBe(0);
  expect(lookup).not.toHaveBeenCalled();
});
