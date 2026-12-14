import { mkdir, symlink, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { AccountResult, ProvisionServices } from '@stellar-revive/core';
import { validClassicAddress } from '@stellar-revive/stellar-adapter';
import { localAttempts } from './src/attempts.js';
import { runCli } from './src/cli.js';

const address = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const absent = { state: 'absent', ledger: 1 } as const;
const present = {
  state: 'present',
  ledger: 2,
  balanceStroops: '9007199254740993',
} as const;
const flag = '--confirm-testnet-funding';
const base = ['provision-account', 'examples/payment-demo/revive.yaml'];
let root: string, path: string, record: string, args: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'revive-'));
  path = join(root, 'bindings.json');
  record = join(root, 'state', 'testnet-' + address + '.json');
  args = [...base, '--bindings', path, '--account', 'admin'];
  await writeFile(
    path,
    JSON.stringify({
      version: 1,
      network: 'testnet',
      project: 'stellar-payment-demo',
      accounts: { admin: address },
    }),
  );
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function fixture(...reads: AccountResult[]) {
  const fund = vi
    .fn<ProvisionServices['fund']>()
    .mockResolvedValue('acknowledged');
  const lookup = vi.fn(
    async () => new Map([[address, reads.shift() ?? absent]]),
  );
  const services = {
    inspector: { valid: validClassicAddress, lookup },
    attempts: localAttempts(join(root, 'state')),
    fund,
  };
  async function run(argv: string[]) {
    let out = '',
      err = '';
    const code = await runCli(
      argv,
      { out: (s) => (out += s), err: (s) => (err += s) },
      undefined,
      undefined,
      services,
    );
    return { out, err, code };
  }
  return { run, fund, lookup };
}
it('previews an absent account with no state or funding', async () => {
  const { run, fund } = fixture();
  const human = await run(args);
  expect(human.code).toBe(0);
  expect(human.out).toContain(
    'Mode: preview\nInitial: absent at ledger 1\nFunding requests: 0',
  );
  const json = await run([...args, '--json']);
  expect(JSON.parse(json.out)).toMatchObject({
    mode: 'preview',
    status: 'preview-ready',
    address,
  });
  expect(json.err).toBe('');
  expect(await readdir(root)).toEqual(['bindings.json']);
  expect(fund).not.toHaveBeenCalled();
});
it('requires one explicit selection and both files', async () => {
  const { run, lookup, fund } = fixture();
  for (const bad of [
    base,
    [...base, '--account', 'admin'],
    args.slice(0, -2),
    [...args, '--account=issuer'],
    [...args, '--bindings', path],
    [...args, '--network', 'mainnet'],
    [...args, '--extra'],
    [...args, '--confirm-testnet-funding=true'],
  ]) {
    const result = await run(bad);
    expect(result.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).toBeTruthy();
  }
  expect(lookup).not.toHaveBeenCalled();
  expect(fund).not.toHaveBeenCalled();
});
it('blocks an unbound account without RPC', async () => {
  const { run, lookup, fund } = fixture();
  const result = await run([...args.slice(0, -1), 'issuer', flag, '--json']);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.out)).toMatchObject({
    status: 'blocked-unbound',
    fundingRequests: 0,
  });
  expect(lookup).not.toHaveBeenCalled();
  expect(fund).not.toHaveBeenCalled();
});
it('persists only the public reservation before sending and skips on rerun', async () => {
  const { run, fund } = fixture(absent, absent, present, present);
  let saved = '';
  fund.mockImplementationOnce(async () => {
    saved = await readFile(record, 'utf8');
    return 'acknowledged';
  });
  const command = [...args, flag, '--json'];
  const result = await run(command);
  expect(result.code).toBe(0);
  expect(JSON.parse(saved)).toEqual({
    version: 1,
    project: 'stellar-payment-demo',
    network: 'testnet',
    address,
    id: 'account:admin',
    status: 'reserved',
    createdAt: expect.any(String),
  });
  expect(JSON.parse(result.out)).toMatchObject({
    mode: 'execution',
    status: 'present-after-attempt',
    final: present,
    fundingRequests: 1,
  });
  expect(JSON.parse((await run(command)).out).status).toBe('already-present');
  expect(fund).toHaveBeenCalledTimes(1);
});
it('retains an ambiguous attempt across invocations and logical names', async () => {
  const { run, fund } = fixture();
  fund.mockResolvedValueOnce('timeout');
  const command = [...args, flag, '--json'];
  const first = await run(command);
  expect(first.code).toBe(3);
  const preview = await run([...args, '--json']);
  expect(preview.code).toBe(2);
  expect(JSON.parse(preview.out).reason).toBe('pending');
  expect(JSON.parse(first.out)).toMatchObject({
    status: 'funding-outcome-unknown',
    response: 'timeout',
  });
  await writeFile(
    path,
    (await readFile(path, 'utf8')).replace('admin', 'issuer'),
  );
  const second = await run([...args.slice(0, -1), 'issuer', flag, '--json']);
  expect(second.code).toBe(2);
  expect(JSON.parse(second.out)).toMatchObject({
    reason: 'pending',
    fundingRequests: 0,
  });
  expect(fund).toHaveBeenCalledTimes(1);
});
it('permits only one of two concurrent CLI executions in a shared directory', async () => {
  const one = fixture(absent, absent, present),
    two = fixture(absent, absent, present);
  const results = await Promise.all(
    [one, two].map((f) => f.run([...args, flag])),
  );
  expect(results.map((r) => r.code).sort()).toEqual([0, 2]);
  expect(one.fund.mock.calls.length + two.fund.mock.calls.length).toBe(1);
});
it('isolates directories and rejects unsafe record names', async () => {
  const attempt = {
    address,
    network: 'testnet',
    project: 'project',
    id: 'account:admin',
  } as const;
  for (const sub of ['a', 'b']) {
    const store = localAttempts(join(root, sub));
    await expect(
      store.reserve({ ...attempt, address: '../escape' }),
    ).rejects.toThrow();
    expect(await store.reserve(attempt)).toMatchObject({
      verify: expect.any(Function),
    });
    expect(await store.reserve({ ...attempt, project: 'different' })).toBe(
      'pending',
    );
  }
});
it('preserves corrupt, truncated and oversized records and fails closed', async () => {
  const { run, fund } = fixture(absent, absent, present);
  await run([...args, flag]);
  const original = await readFile(record, 'utf8');
  for (const raw of [
    '',
    original.replace('reserved', 'other'),
    original.replace(address, 'bad'),
    original.replace('"version"', '"version":2,"version"'),
    'x'.repeat(1025),
  ]) {
    await writeFile(record, raw);
    const result = await run([...args, flag, '--json']);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.out).reason).toBe('corrupt');
    expect(await readFile(record, 'utf8')).toBe(raw);
  }
  expect(fund).toHaveBeenCalledTimes(1);
});
it('blocks if the directory cannot be created', async () => {
  const { run, fund } = fixture();
  await writeFile(join(root, 'state'), 'occupied');
  const result = await run([...args, flag]);
  expect(result.code).toBe(2);
  expect(result.err).toContain('storage-failure');
  expect(fund).not.toHaveBeenCalled();
});

it('enforces exclusivity across independent Node processes', async () => {
  const script = `
 import {localAttempts} from './apps/cli/dist/attempts.js'
 const status=await localAttempts(process.argv[1]).reserve({network:'testnet',project:'demo',id:'account:admin',address:process.argv[2]})
 console.log(typeof status==='string'?status:await status.verify()?'reserved':'invalid')
 `;
  const launch = () =>
    promisify(execFile)(
      process.execPath,
      ['--input-type=module', '-e', script, join(root, 'state'), address],
      { timeout: 12000 },
    );
  const results = await Promise.all([launch(), launch()]);
  const states = results.map((r) => r.stdout.trim());
  expect(states.filter((s) => s === 'reserved')).toHaveLength(1);
  expect(states.some((s) => s === 'pending' || s === 'corrupt')).toBe(true);
}, 15000);

it('reports verified presence but exits nonzero for an uncertain request', async () => {
  const { run, fund } = fixture(absent, absent, present);
  fund.mockResolvedValueOnce('timeout');
  const result = await run([...args, flag, '--json']);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.out)).toMatchObject({
    status: 'present-after-attempt',
    response: 'timeout',
    final: present,
  });
  expect(result.err).toContain('uncertain');
});
it('blocks a linked state directory without writing through it', async () => {
  const other = join(root, 'other');
  await mkdir(other);
  await symlink(
    other,
    join(root, 'state'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const { run, fund } = fixture();
  expect((await run([...args, flag])).code).toBe(2);
  expect(await readdir(other)).toEqual([]);
  expect(fund).not.toHaveBeenCalled();
});
it.each(['replace', 'truncate'] as const)(
  'blocks a reservation changed during recheck: %s',
  async (kind) => {
    const { run, lookup, fund } = fixture();
    lookup
      .mockResolvedValueOnce(new Map([[address, absent]]))
      .mockImplementationOnce(async () => {
        const data = await readFile(record);
        if (kind === 'replace') {
          await rename(record, record + '.old');
          await writeFile(record, data);
        } else await writeFile(record, '');
        return new Map([[address, absent]]);
      });
    const result = await run([...args, flag, '--json']);
    expect(JSON.parse(result.out)).toMatchObject({
      status: 'blocked-pending-attempt',
      reason: 'corrupt',
      fundingRequests: 0,
    });
    expect(fund).not.toHaveBeenCalled();
  },
);
