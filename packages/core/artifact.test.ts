import { createHash } from 'node:crypto';
import {
  link,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
  readFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inspectArtifact, MAX_WASM_BYTES } from './src/index.js';
import { runCli } from '../../apps/cli/src/cli.js';

// Generic empty WASM module for parser tests only.
const moduleBytes = Buffer.from('0061736d01000000', 'hex');
let dir: string, yaml: string, file: string;
const inspect = (path = 'payment.wasm') =>
  inspectArtifact(yaml, 'payment', path);
beforeEach(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('No network');
    }),
  );
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sr-wasm-')));
  yaml = join(dir, 'revive.yaml');
  file = join(dir, 'payment.wasm');
  await writeFile(
    yaml,
    'version: 1\nproject: test\nnetwork: testnet\naccounts: [{name: admin}]\ncontracts: [{name: payment, deployer: admin, wasm: ./payment.wasm}]',
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
it('hashes exact bytes, reports generic validity and never suggests deployability', async () => {
  await writeFile(file, moduleBytes);
  expect(await inspect()).toMatchObject({
    contract: 'payment',
    path: 'payment.wasm',
    byteLength: 8,
    sha256: createHash('sha256').update(moduleBytes).digest('hex'),
    soroban: {
      compatibility: 'missing-metadata',
      protocol: null,
      deployability: 'unverified',
    },
  });
});
it('distinguishes declared interface evidence from proven compatibility', async () => {
  const custom = (tag: string, body: Buffer) =>
    Buffer.concat([
      Buffer.from([0, tag.length + 1 + body.length, tag.length]),
      Buffer.from(tag),
      body,
    ]);
  const env = Buffer.from('000000000000001b00000000', 'hex');
  const data = () =>
    Buffer.concat([
      moduleBytes,
      custom('contractenvmetav0', env),
      custom('contractspecv0', Buffer.of(1)),
    ]);
  await writeFile(file, data());
  expect((await inspect()).soroban).toMatchObject({
    protocol: 27,
    compatibility: 'metadata-only',
    deployability: 'unverified',
  });
  env[7] = 50;
  await writeFile(file, data());
  expect((await inspect()).soroban.compatibility).toBe('unsupported-interface');
  await writeFile(
    file,
    Buffer.concat([data(), custom('contractenvmetav0', env)]),
  );
  await expect(inspect()).rejects.toThrow(/Malformed/);
});
it('rejects missing, empty, bad version, malformed section and oversized bytes', async () => {
  await expect(inspect()).rejects.toThrow(/unavailable/);
  for (const bad of [
    Buffer.alloc(0),
    Buffer.from('0061736d02000000', 'hex'),
    Buffer.concat([moduleBytes, Buffer.of(1, 5)]),
    Buffer.alloc(MAX_WASM_BYTES + 1),
  ]) {
    await writeFile(file, bad);
    await expect(inspect()).rejects.toThrow(/WASM|Malformed/);
  }
});
it('rejects traversal, absolute paths, drives and unsafe Windows path forms', async () => {
  for (const path of [
    '../payment.wasm',
    file,
    '/payment.wasm',
    'C:/bad.wasm',
    'a\\b.wasm',
    'NUL.wasm',
    'a:stream.wasm',
    'a/./b.wasm',
    'a.txt',
  ])
    await expect(inspect(path)).rejects.toThrow(/Invalid/);
});
it('rejects directories, hardlinks and redirected parent directories', async () => {
  const sub = join(dir, 'sub');
  await mkdir(sub);
  await mkdir(join(dir, 'directory.wasm'));
  await expect(inspect('directory.wasm')).rejects.toThrow();
  await writeFile(join(sub, 'file.wasm'), moduleBytes);
  await symlink(sub, join(dir, 'alias'), 'junction');
  await expect(inspect('alias/file.wasm')).rejects.toThrow();
  await link(join(sub, 'file.wasm'), file);
  await expect(inspect()).rejects.toThrow();
});
it.each(['replace', 'grow'])(
  'detects %s during a descriptor read',
  async (mode) => {
    await writeFile(file, moduleBytes);
    const probe = await open(file);
    const proto = Object.getPrototypeOf(probe);
    await probe.close();
    const read = proto.read;
    let changed = false;
    vi.spyOn(proto, 'read').mockImplementationOnce(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      const result = await read.apply(this, args);
      if (mode === 'replace') await rename(file, join(dir, 'old.wasm'));
      await writeFile(
        file,
        mode === 'replace' ? moduleBytes : Buffer.alloc(300000),
      );
      changed = true;
      return result;
    });
    await expect(inspect()).rejects.toThrow(/unavailable/);
    expect(changed).toBe(true);
  },
);
it('offers deterministic JSON, safe errors and nonzero status offline', async () => {
  const run = async (name = 'payment', json = true) => {
    let out = '',
      err = '';
    const status = await runCli(
      [
        'inspect-artifact',
        yaml,
        '--contract',
        name,
        ...(json ? ['--json'] : []),
      ],
      { out: (s) => (out += s), err: (s) => (err += s) },
    );
    return { out, err, status };
  };
  const missing = await run();
  expect(missing.status).toBe(1);
  expect(missing.err).not.toContain(dir);
  await writeFile(file, moduleBytes);
  expect((await run('other')).status).toBe(1);
  const first = await run();
  expect(first.status).toBe(0);
  expect(JSON.parse(first.out)).toEqual(await inspect());
  expect(await run()).toEqual(first);
  expect((await run('payment', false)).out).toContain(
    'deployability unverified',
  );
});
if (process.env.SR_VERIFY_PAYMENT_BUILD === '1') {
  it('checks the actual CLI-built payment artifact against the pinned interface and exported functions', async () => {
    const report = await inspectArtifact(
      'examples/payment-demo/revive.yaml',
      'payment',
      'contracts/payment.wasm',
    );
    const raw = await readFile('examples/payment-demo/contracts/payment.wasm');
    const cliReport = JSON.parse(
      await readFile('examples/payment-demo/contracts/inspection.json', 'utf8'),
    );
    expect(cliReport).toEqual(report);
    expect(report.sha256).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(report.soroban).toMatchObject({
      protocol: 27,
      preRelease: 0,
      compatibility: 'metadata-only',
    });
    const mod = new WebAssembly.Module(raw);
    expect(WebAssembly.Module.exports(mod).map((x) => x.name)).toEqual(
      expect.arrayContaining([
        '__constructor',
        'admin',
        'amount',
        'configure',
        'record',
        'count',
        'lookup',
      ]),
    );
  });
}
