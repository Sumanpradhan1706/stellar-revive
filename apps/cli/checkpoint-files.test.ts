import { execFileSync } from 'node:child_process';
import type { BigIntStats } from 'node:fs';
import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointWriter, readPublicFile } from './src/checkpoint-files.js';

// Intercept individual filesystem boundaries in a disposable workspace.
// All unspecified operations go to the real filesystem.
const hooks = vi.hoisted(() => ({
  canonical: vi.fn((s: string) => s),
  stat: vi.fn((s: BigIntStats) => s),
  beforeStat: vi.fn(async (path: string) => {
    void path;
  }),
  afterRead: vi.fn(async () => {}),
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    realpath: async (path: string) => hooks.canonical(await fs.realpath(path)),
    lstat: async (path: string, options: { bigint: true }) => {
      await hooks.beforeStat(path);
      return hooks.stat(await fs.lstat(path, options));
    },
    open: async (path: string, flags: number | string, mode?: number) => {
      const file = await fs.open(path, flags, mode);
      const read = file.read.bind(file);
      return {
        stat: file.stat.bind(file),
        writeFile: file.writeFile.bind(file),
        sync: file.sync.bind(file),
        close: file.close.bind(file),
        read: async (
          buffer: Buffer,
          offset: number,
          length: number,
          position: number,
        ) => {
          const result = await read(buffer, offset, length, position);
          await hooks.afterRead();
          return result;
        },
      };
    },
  };
});
const home = process.cwd(),
  dir = '.revive-checkpoints',
  out = dir + '/safe.json';
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'revive-path-'));
  process.chdir(await realpath(root));
  execFileSync('git', ['init', '-q']);
  await writeFile('.gitignore', dir + '/\n');
  await writeFile('input', 'public');
  vi.clearAllMocks();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  process.chdir(home);
  await rm(root, { recursive: true, force: true });
});
describe('R2 native filesystem controls', () => {
  it('rejects a redirect through an ancestor junction or directory symlink', async () => {
    await mkdir('actual');
    await writeFile('actual/input', 'target');
    await symlink(
      resolve('actual'),
      'alias',
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(readPublicFile('alias/input', 32)).rejects.toThrow();
  });
  it('rejects hard-linked public inputs', async () => {
    await link('input', 'copy');
    await expect(readPublicFile('copy', 32)).rejects.toThrow();
  });
  it('rejects synthetic private paths before filesystem inspection', async () => {
    for (const path of [
      '.revive/testnet-synthetic.json',
      '.ReViVe/transactions/fixture',
      '.revive/transaction-stage-test/input',
      '.stellar-transactions/example',
    ]) {
      await expect(readPublicFile(path, 32)).rejects.toThrow(
        'Unsafe checkpoint',
      );
    }
    expect(hooks.beforeStat).not.toHaveBeenCalled();
  });
  it('rejects invalid names even inside an ignored directory', async () => {
    for (const name of [
      'CON.json',
      'aux.json',
      'pending-case.json',
      'A.json',
      'a.json:alternate',
      'one/two.json',
      '../x.json',
      'a'.repeat(49) + '.json',
    ]) {
      await expect(checkpointWriter(dir + '/' + name)).rejects.toThrow(
        'Unsafe checkpoint',
      );
    }
    expect(hooks.beforeStat).not.toHaveBeenCalled();
  });
  it('does not overwrite a file created after destination validation', async () => {
    const publish = await checkpointWriter(out);
    await writeFile(out, 'original');
    await expect(checkpointWriter(out)).rejects.toThrow('Destination exists');
    await expect(publish('replacement')).rejects.toThrow();
    expect(await readFile(out, 'utf8')).toBe('original');
  });
  it.runIf(process.platform !== 'win32')(
    'rejects a native POSIX leaf symlink',
    async () => {
      await symlink('input', 'alias');
      await expect(readPublicFile('alias', 32)).rejects.toThrow();
    },
  );
});
describe('R2 controlled filesystem boundaries', () => {
  it.runIf(process.platform === 'win32')(
    'R3 rejects a controlled short-to-long cwd expansion before publication',
    async () => {
      await mkdir('REVIVE~1');
      process.chdir('REVIVE~1');
      hooks.canonical.mockImplementationOnce(() =>
        resolve('..', 'ReviveWorkspace'),
      );
      await expect(checkpointWriter(out)).rejects.toThrow('Unsafe checkpoint');
      expect(hooks.canonical).toHaveBeenCalledTimes(1);
      expect(hooks.stat).toHaveBeenCalledTimes(1);
      await expect(readFile(out)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );
  it('rejects a redirected ancestor even if canonical spelling looks case-only', async () => {
    await mkdir('destination');
    await writeFile('destination/input', 'target');
    await symlink(
      resolve('destination'),
      'redirect',
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    hooks.canonical.mockImplementationOnce(() => resolve('REDIRECT', 'input'));
    await expect(readPublicFile('redirect/input', 32)).rejects.toThrow(
      'Unsafe checkpoint',
    );
    expect(hooks.afterRead).not.toHaveBeenCalled();
  });
  it.each(['ino', 'dev'] as const)(
    'rejects unavailable, zero or mismatched %s',
    async (key) => {
      for (const value of [undefined, 0n, 1n]) {
        hooks.stat.mockImplementationOnce((s) =>
          Object.assign(s, { [key]: value === 1n ? s[key] + 1n : value }),
        );
        await expect(readPublicFile('input', 32)).rejects.toThrow(
          'Unsafe checkpoint',
        );
      }
    },
  );
  it('rejects a case-only candidate pointing to another object before reading', async () => {
    hooks.canonical.mockImplementationOnce((s) => s.slice(0, -5) + 'INPUT');
    hooks.stat.mockImplementation((s) => {
      if (s.isFile() && hooks.canonical.mock.calls.length) s.ino += 1n;
      return s;
    });
    await expect(readPublicFile('input', 32)).rejects.toThrow(
      'Unsafe checkpoint',
    );
    expect(hooks.afterRead).not.toHaveBeenCalled();
  });
  it('keeps POSIX exact even when the requested object would match', async () => {
    vi.stubGlobal(
      'process',
      Object.create(process, { platform: { value: 'linux' } }),
    );
    hooks.canonical.mockImplementationOnce((s) => s.slice(0, -5) + 'INPUT');
    await expect(readPublicFile('input', 32)).rejects.toThrow(
      'Unsafe checkpoint',
    );
    expect(hooks.stat).toHaveBeenCalledTimes(1);
  });
  it('rejects canonical transformations outside ASCII case', async () => {
    for (const replacement of ['input.', 'other', 'İnput', 'INPUT~1']) {
      hooks.canonical.mockImplementationOnce(
        (s) => s.slice(0, -5) + replacement,
      );
      await expect(readPublicFile('input', 32)).rejects.toThrow(
        'Unsafe checkpoint',
      );
    }
    expect(hooks.afterRead).not.toHaveBeenCalled();
  });
  it('rechecks canonical spelling after a bounded read', async () => {
    hooks.afterRead.mockImplementationOnce(async () => {
      hooks.canonical.mockImplementationOnce((path) => path + '.redirect');
    });
    await expect(readPublicFile('input', 32)).rejects.toThrow(
      'Unsafe checkpoint',
    );
    expect(hooks.canonical).toHaveBeenCalledTimes(2);
  });
  it('detects real growth while the descriptor is open', async () => {
    hooks.afterRead.mockImplementationOnce(() => appendFile('input', '!'));
    await expect(readPublicFile('input', 6)).rejects.toThrow(
      'Unsafe checkpoint',
    );
    expect(await readFile('input', 'utf8')).toBe('public!');
  });
  it('does not publish or unlink a substituted temporary file', async () => {
    const publish = await checkpointWriter(out);
    let pending = '',
      seen = 0;
    hooks.beforeStat.mockImplementation(async (path) => {
      if (path.startsWith(dir + '/pending-') && ++seen === 2) {
        pending = path;
        await rename(path, dir + '/moved');
        await writeFile(path, 'substitution', { flag: 'wx' });
      }
    });
    await expect(publish('original')).rejects.toThrow('Unsafe checkpoint');
    expect(await readFile(pending, 'utf8')).toBe('substitution');
    expect(await readFile(dir + '/moved', 'utf8')).toBe('original');
    await expect(readFile(out)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
