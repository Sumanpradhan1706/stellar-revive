import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, renameSync, rmSync } from 'node:fs';
import {
  mkdtemp,
  writeFile,
  readFile,
  rm,
  mkdir,
  link,
  rename,
  symlink,
  readdir,
  realpath,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { it, expect, vi, beforeEach, afterEach, describe } from 'vitest';
import { accountInspector } from '@stellar-revive/stellar-adapter';
import type { AccountInspector } from '@stellar-revive/core';
import { runCli } from './src/cli.js';
import {
  checkpointWriter,
  readCheckpointFile,
} from './src/checkpoint-files.js';

const home = process.cwd(),
  dir = '.revive-checkpoints',
  out = dir + '/before.json';
const address = 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H';
const capture = [
  'checkpoint',
  'b.yaml',
  '--bindings',
  'mapping.json',
  '--out',
  out,
  '--json',
];
const offline = ['--checkpoint', out, '--current', out, '--json'];
const reader: AccountInspector = {
  ...accountInspector,
  lookup: async () =>
    new Map([
      [address, { state: 'present', ledger: 123, balanceStroops: '123' }],
    ]),
};
async function run(args: string[], inspector: AccountInspector = reader) {
  let stdout = '',
    stderr = '';
  const code = await runCli(
    args,
    {
      out: (s) => {
        stdout += s;
      },
      err: (s) => {
        stderr += s;
      },
    },
    undefined,
    inspector,
  );
  return { code, stdout, stderr };
}
// Retain the creation identity independently of the spelling used by the CLI.
function directoryId(path: string) {
  const s = lstatSync(path, { bigint: true });
  if (!s.isDirectory() || s.isSymbolicLink() || s.dev <= 0n || s.ino <= 0n)
    throw Error('Invalid fixture directory');
  return { dev: s.dev, ino: s.ino };
}
function workspace(original: string) {
  const created = directoryId(original);
  const root = realpathSync.native(original);
  function verify(path: string) {
    const current = directoryId(path);
    if (created.dev !== current.dev || created.ino !== current.ino)
      throw Error('Fixture identity changed');
  }
  verify(root);
  verify(original);
  return {
    root,
    original,
    created,
    verify,
    enter(path: string) {
      try {
        verify(path);
        process.chdir(path);
        verify('.');
      } catch {
        throw Error('Fixture entry refused');
      }
    },
    dispose() {
      verify(root);
      // Recheck after detaching the name, before recursive removal.
      const detached = join(dirname(root), 'revive-clean-' + randomUUID());
      renameSync(root, detached);
      verify(detached);
      rmSync(detached, { recursive: true });
    },
  };
}
type Fixture = ReturnType<typeof workspace>;

function classify(path: string, fixture: Fixture) {
  const actual = realpathSync.native(path);
  const target = directoryId(actual);
  const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const components = path.split(sep),
    canonical = actual.split(sep);
  let ancestorRedirectDetected = false;
  for (let p = dirname(path); p !== dirname(p); p = dirname(p))
    if (lstatSync(p).isSymbolicLink()) ancestorRedirectDetected = true;
  const localDriveSyntax = /^[A-Za-z]:\\[^:]*$/.test(path);
  const exactCanonicalMatch = path === actual;
  const asciiFoldedMatch = fold(path) === fold(actual);
  const sameDevice = target.dev === fixture.created.dev;
  const sameInode = target.ino === fixture.created.ino;
  return {
    platform: process.platform,
    localDriveSyntax,
    exactCanonicalMatch,
    asciiFoldedMatch,
    shortNameIndicator: components.some((c) => /~\d/.test(c)),
    componentCountChanged: components.length !== canonical.length,
    componentLengthsChanged: components.some(
      (c, i) => c.length !== canonical[i]?.length,
    ),
    sameDevice,
    sameInode,
    positiveIdentity: target.dev > 0n && target.ino > 0n,
    ancestorRedirectDetected,
    supported:
      sameDevice &&
      sameInode &&
      (process.platform === 'win32'
        ? localDriveSyntax && asciiFoldedMatch && !ancestorRedirectDetected
        : exactCanonicalMatch),
  };
}

describe('environment CLI', () => {
  let root: string;
  let fixture: Fixture | undefined;
  beforeEach(async () => {
    try {
      fixture = workspace(await mkdtemp(join(tmpdir(), 'revive-env-')));
      root = fixture.root;
      fixture.enter(root);
      execFileSync('git', ['init', '-q'], { stdio: 'pipe' });
      await writeFile('.gitignore', dir + '/\n');
      await writeFile(
        'b.yaml',
        'version: 1\nnetwork: testnet\nproject: example\naccounts: [{name: user}]',
      );
      await writeFile(
        'mapping.json',
        JSON.stringify({
          version: 1,
          network: 'testnet',
          project: 'example',
          accounts: { user: address },
        }),
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(() => {
          throw Error('unexpected network');
        }),
      );
    } catch {
      throw Error('Environment fixture setup failed');
    }
  });
  afterEach(() => {
    const active = fixture;
    fixture = undefined;
    try {
      process.chdir(home);
      active?.dispose();
    } catch {
      throw Error('Environment fixture restoration or cleanup failed');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('R3 qualifies the original workspace separately from canonical entry', async () => {
    const active = fixture!;
    try {
      const original = classify(active.original, active);
      const canonicalWorkspaceAccepted = await checkpointWriter(out).then(
        (writer) => typeof writer === 'function',
        () => false,
      );
      active.enter(active.original);
      const entered = classify(resolve('.'), active);
      process.stdout.write(
        'SR007 workspace ' +
          JSON.stringify({
            ...original,
            enteredSupported: entered.supported,
            canonicalWorkspaceAccepted,
          }) +
          '\n',
      );
      expect(canonicalWorkspaceAccepted).toBe(true);
      if (entered.supported)
        await expect(checkpointWriter(out)).resolves.toBeTypeOf('function');
      else
        await expect(checkpointWriter(out)).rejects.toThrow(
          'Unsafe checkpoint',
        );
    } catch {
      throw Error('Original workspace qualification failed');
    } finally {
      active.enter(root);
    }
  });
  it.runIf(process.platform === 'win32')(
    'R3 rejects a genuine short workspace alias when available',
    async () => {
      const active = fixture!;
      try {
        // Expand only the current directory. No path is interpolated into shell input.
        const short = execFileSync(
          'cmd.exe',
          ['/d', '/u', '/c', 'for %I in (.) do @echo %~sI'],
          { stdio: ['ignore', 'pipe', 'pipe'] },
        )
          .toString('utf16le')
          .trim();
        const evidence = classify(short, active);
        if (evidence.asciiFoldedMatch) {
          process.stdout.write('SR007 short alias unavailable\n');
          return;
        }
        expect(evidence.shortNameIndicator).toBe(true);
        active.enter(short);
        expect(classify(resolve('.'), active).supported).toBe(false);
        await expect(checkpointWriter(out)).rejects.toThrow(
          'Unsafe checkpoint',
        );
      } catch {
        throw Error('Short workspace qualification failed');
      } finally {
        active.enter(root);
      }
    },
  );
  it('R3 restores cwd and refuses entry or cleanup of a replacement', async () => {
    const child = workspace(await mkdtemp(join(root, 'child-')));
    try {
      child.enter(child.root);
      child.verify('.');
    } finally {
      fixture!.enter(root);
    }
    expect(process.cwd() === root).toBe(true);
    const moved = join(root, 'saved');
    await rename(child.root, moved);
    await mkdir(child.root);
    await writeFile(join(child.root, 'marker'), 'replacement');
    expect(() => child.enter(child.root)).toThrow('Fixture entry refused');
    expect(() => child.dispose()).toThrow('Fixture identity changed');
    expect(await readFile(join(child.root, 'marker'), 'utf8')).toBe(
      'replacement',
    );
    child.verify(moved);
  });
  it.runIf(process.platform === 'win32')(
    'R2 native Windows capture and offline review survive case-only path changes',
    async () => {
      const canonical = await realpath(root);
      const workspace = join(canonical, 'Parent', 'Workspace');
      await mkdir(workspace, { recursive: true });
      const inputs = ['b.yaml', 'mapping.json'];
      for (const name of inputs)
        await writeFile(join(workspace, name), await readFile(name));
      for (const [index, path] of [
        workspace,
        join(canonical, 'PARENT', 'Workspace'),
        join(canonical, 'Parent', 'workspace'),
      ].entries()) {
        process.chdir(path);
        expect(await realpath('.')).toBe(workspace);
        const file = dir + '/case' + index + '.json';
        const result = await run([...capture.slice(0, 5), file, '--json']);
        expect(result.code).toBe(0);
        expect(await readCheckpointFile(file)).toBe(result.stdout);
        const lookup = vi.fn(reader.lookup);
        for (const command of ['diff', 'recover-plan']) {
          const checked = await run(
            [
              command,
              '--checkpoint',
              dir + '/case0.json',
              '--current',
              file,
              '--json',
            ],
            { ...reader, lookup },
          );
          expect(checked.code).toBe(0);
          expect(JSON.parse(checked.stdout).reset).toBe('not-inferred');
        }
        expect(lookup).not.toHaveBeenCalled();
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(await readdir(dir)).toHaveLength(3);
    },
    30000,
  );
  it('rejects a rehashed summary in either offline file before emitting advice', async () => {
    const original = await run(capture);
    expect(original.code).toBe(0);
    const doc = JSON.parse(original.stdout);
    doc.resources[0].state = 'absent';
    delete doc.digest;
    doc.digest = createHash('sha256').update(JSON.stringify(doc)).digest('hex');
    const path = dir + '/forged.json';
    const altered = JSON.stringify(doc);
    await writeFile(path, altered);
    const lookup = vi.fn(reader.lookup);
    for (const mode of ['diff', 'recover-plan']) {
      for (const [a, b] of [
        [path, out],
        [out, path],
      ] as const) {
        const result = await run(
          [mode, '--checkpoint', a, '--current', b, '--json'],
          { ...reader, lookup },
        );
        expect(result.code).toBe(1);
        expect(result.stdout).toBe('');
        expect(result.stderr).not.toContain(address);
      }
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await readFile(path, 'utf8')).toBe(altered);
    expect(await readFile(out, 'utf8')).toBe(original.stdout);
    expect((await readdir(dir)).sort()).toEqual(['before.json', 'forged.json']);
  }, 15000);
  it('shows the three read-only commands and version', async () => {
    const help = await run(['--help']);
    for (const name of ['checkpoint', 'diff', 'recover-plan']) {
      expect(help.stdout).toContain(name);
      expect((await run([name, '--help'])).stdout).toContain('--json');
    }
    expect((await run(['--version'])).stdout).toMatch(/^\d+\./);
  });
  it.each([
    ['checkpoint'],
    ['diff', '--checkpoint', out],
    ['recover-plan', '--current', out],
    ['diff', ...offline, '--bindings', 'sensitive'],
    ['recover-plan', 'b.yaml', ...offline],
    ['diff', ...offline, '--json'],
    [...capture, '--out=sensitive'],
    ['checkpoint', '--sensitive'],
  ])(
    'rejects invalid or conflicting arguments without echoing input %j',
    async (...args) => {
      const r = await run(args);
      expect(r.code).toBe(1);
      expect(r.stderr).not.toContain('sensitive');
      expect(r.stdout).toBe('');
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it('publishes once and compares offline deterministically without writes or network', async () => {
    const first = await run(capture);
    expect(first.code, first.stderr).toBe(0);
    expect(await readFile(out, 'utf8')).toBe(first.stdout);
    expect((await run(capture)).code).toBe(1);
    const lookup = vi.fn(reader.lookup);
    for (const mode of ['diff', 'recover-plan']) {
      const report = await run([mode, ...offline], { ...reader, lookup });
      expect(report.code).toBe(0);
      expect(await run([mode, ...offline])).toEqual(report);
      expect(JSON.parse(report.stdout).reset).toBe('not-inferred');
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual(['before.json']);
    expect(await readFile(out, 'utf8')).toBe(first.stdout);
  }, 15000);
  it('returns attention on incomplete capture and review of a missing account', async () => {
    const r = await run(capture, { ...reader, lookup: async () => new Map() });
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).complete).toBe(false);
    const live = await run(
      [
        'recover-plan',
        'b.yaml',
        '--bindings',
        'mapping.json',
        '--checkpoint',
        out,
      ],
      {
        ...reader,
        lookup: async () =>
          new Map([[address, { state: 'absent', ledger: 124 }]]),
      },
    );
    expect(live.code).toBe(2);
    expect(live.stdout).toContain('manual-review');
    expect(live.stdout).not.toContain('review-account');
    expect(await readdir(dir)).toEqual(['before.json']);
  });
  it('rejects ignored-path exceptions and traversal before inspection', async () => {
    const lookup = vi.fn(reader.lookup);
    await writeFile('.gitignore', '');
    for (const path of [
      out,
      '../bad.json',
      dir + '/../bad.json',
      dir + '/aux.json',
      'other.json',
    ]) {
      expect(
        (await run([...capture.slice(0, 5), path], { ...reader, lookup })).code,
      ).toBe(1);
    }
    expect(lookup).not.toHaveBeenCalled();
  });
  it('rejects directory substitution between validation and publication', async () => {
    const save = await checkpointWriter(out);
    await rename(dir, 'moved');
    await mkdir(dir, { mode: 0o700 });
    await expect(save('test')).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
    expect(await readdir('moved')).toEqual([]);
  });
  it('rejects linked directories, hardlinks, oversized input and invalid UTF-8', async () => {
    await mkdir('external', { mode: 0o700 });
    await symlink(join(root, 'external'), dir, 'junction');
    await expect(checkpointWriter(out)).rejects.toThrow();
    await rm(dir);
    await mkdir(dir, { mode: 0o700 });
    await link('b.yaml', out);
    await expect(readCheckpointFile(out)).rejects.toThrow();
    await rm(out);
    await writeFile(out, Buffer.from([255]));
    await expect(readCheckpointFile(out)).rejects.toThrow();
    await writeFile(out, Buffer.alloc(1024 * 1024 + 1));
    await expect(readCheckpointFile(out)).rejects.toThrow();
  });
  it('does not replace a racing destination or leave partial output', async () => {
    const publish = await checkpointWriter(out);
    await writeFile(out, 'existing');
    await expect(publish('replacement')).rejects.toThrow();
    expect(await readFile(out, 'utf8')).toBe('existing');
    expect(await readdir(dir)).toEqual(['before.json']);
  });
});
