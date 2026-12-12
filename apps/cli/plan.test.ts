import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
const run = (...args: string[]) =>
  spawnSync(process.execPath, ['apps/cli/dist/index.js', ...args], {
    encoding: 'utf8',
  });
const demo = 'examples/payment-demo/revive.yaml';
it('shows offline dependencies in the terminal', () => {
  const r = run('plan', demo);
  expect(r.status).toBe(0);
  for (const field of [
    'stellar-payment-demo',
    'testnet',
    'offline',
    'Resources: 6',
    'trustline:customer:shopusd (requires account:customer, asset:shopusd)',
    'No blockchain transactions submitted',
  ])
    expect(r.stdout).toContain(field);
});
it('prints only JSON to stdout and accepts spaces in paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan test '));
  try {
    const file = join(dir, 'with spaces.yaml');
    await writeFile(
      file,
      'version: 1\nproject: demo\nnetwork: testnet\naccounts: [{name: a}]',
    );
    const r = run('plan', file, '--json');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout)).toMatchObject({
      mode: 'offline',
      steps: [{ id: 'account:a' }],
    });
    expect(r.stdout).toBe(JSON.stringify(JSON.parse(r.stdout)) + '\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('reports a missing plan file only on stderr', () => {
  const r = run('plan', 'absent-sr002.yaml', '--json');
  expect(r.status).toBe(1);
  expect(r.stdout).toBe('');
  expect(r.stderr).toContain('file not found');
});
it.each([
  ['contract:missing', 'Unknown prerequisite'],
  ['contract:b', 'Circular dependency'],
])('rejects %s in both commands', async (dep, message) => {
  const dir = await mkdtemp(join(tmpdir(), 'bad-plan-'));
  try {
    const file = join(dir, 'bad.yaml');
    await writeFile(
      file,
      `version: 1
project: demo
network: testnet
accounts: [{name: admin}]
contracts:
  - {name: a, deployer: admin, wasm: a.wasm, dependsOn: [${dep}]}
  - {name: b, deployer: admin, wasm: b.wasm, dependsOn: [contract:a]}`,
    );
    for (const r of [run('plan', file, '--json'), run('validate', file)]) {
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain(message);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
