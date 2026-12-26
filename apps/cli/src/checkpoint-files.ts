import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { open, link, unlink, lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { MAX_CHECKPOINT_BYTES } from '@stellar-revive/core';

const directory = '.revive-checkpoints';
function safe(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsafe checkpoint file.');
}
function same(a: BigIntStats, b: BigIntStats) {
  safe(
    typeof a.ino === 'bigint' &&
      a.ino > 0n &&
      a.ino === b.ino &&
      typeof a.dev === 'bigint' &&
      a.dev > 0n &&
      a.dev === b.dev,
  );
}

// Only ASCII case may differ on a local Windows drive. A spelling match
// never substitutes for checking the objects behind both paths.
const foldAscii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

async function canonical(path: string, observed: BigIntStats) {
  const requested = resolve(path);
  const actual = await realpath(path);
  if (process.platform === 'win32') {
    safe(
      /^[A-Za-z]:\\[^:]*$/.test(requested) &&
        foldAscii(requested) === foldAscii(actual),
    );
    // A junction can target a sibling whose name differs only in case.
    // Check the requested ancestry without following the final component.
    for (let p = dirname(requested); p !== dirname(p); p = dirname(p)) {
      const ancestor = await lstat(p, { bigint: true });
      safe(ancestor.isDirectory() && !ancestor.isSymbolicLink());
    }
  } else {
    safe(requested === actual);
  }
  const target = await lstat(actual, { bigint: true });
  safe(!observed.isSymbolicLink() && !target.isSymbolicLink());
  same(observed, target);
}
async function parent(path: string, create = false) {
  safe(
    /^\.revive-checkpoints\/[a-z][a-z0-9_-]{0,47}\.json$/.test(path) &&
      !/\/(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\.json$/.test(path),
  );
  await promisify(execFile)('git', ['check-ignore', '-q', '--', path]);
  if (create) {
    if (process.platform === 'win32')
      await canonical('.', await lstat('.', { bigint: true }));
    try {
      await mkdir(directory, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const stat = await lstat(directory, { bigint: true });
  safe(
    stat.isDirectory() &&
      !stat.isSymbolicLink() &&
      (process.platform === 'win32' || (stat.mode & 0o077n) === 0n),
  );
  await canonical(directory, stat);
  return stat;
}
function regular(stat: BigIntStats, limit: number) {
  safe(
    stat.isFile() &&
      stat.ino &&
      stat.nlink === 1n &&
      stat.size <= BigInt(limit),
  );
}
export async function readPublicFile(path: string, limit: number) {
  safe(
    !/(^|[\\/])(?:\.stellar-transactions|\.revive[\\/](?:testnet-[^\\/]*|transactions|transaction-stage-[^\\/]*))([\\/]|$)/i.test(
      resolve(path),
    ),
  );
  const before = await lstat(path, { bigint: true });
  regular(before, limit);
  await canonical(path, before);
  const file = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await file.stat({ bigint: true });
    same(before, stat);
    regular(stat, limit);
    const bytes = Buffer.alloc(Number(stat.size) + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await file.read(
        bytes,
        used,
        bytes.length - used,
        used,
      );
      if (!bytesRead) break;
      used += bytesRead;
    }
    const after = await lstat(path, { bigint: true });
    same(before, after);
    regular(after, limit);
    safe(
      BigInt(used) === before.size &&
        after.size === before.size &&
        before.mtimeNs === after.mtimeNs &&
        before.ctimeNs === after.ctimeNs,
    );
    await canonical(path, after);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(0, used),
    );
  } finally {
    await file.close();
  }
}

export async function readCheckpointFile(path: string) {
  safe(!path.startsWith(directory + '/pending-'));
  const root = await parent(path);
  const text = await readPublicFile(path, MAX_CHECKPOINT_BYTES);
  same(root, await parent(path));
  return text;
}

// Check destination before requesting any public ledger information. Retain the
// original directory identity across the observation window.
export async function checkpointWriter(path: string) {
  safe(!path.startsWith(directory + '/pending-'));
  const root = await parent(path, true);
  try {
    await lstat(path);
    throw new Error('Destination exists.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return async (text: string) => {
    const size = Buffer.byteLength(text);
    safe(size > 0 && size <= MAX_CHECKPOINT_BYTES);
    const temp = directory + '/pending-' + randomUUID() + '.json';
    same(root, await parent(temp));
    const file = await open(temp, 'wx', 0o600);
    let original: BigIntStats | undefined;
    try {
      try {
        original = await file.stat({ bigint: true });
        regular(original, 0);
        same(root, await parent(path));
        same(original, await lstat(temp, { bigint: true }));
        await file.writeFile(text);
        await file.sync();
      } finally {
        await file.close();
      }
      same(root, await parent(path));
      const written = await lstat(temp, { bigint: true });
      same(original, written);
      regular(written, size);
      safe(
        written.size === BigInt(size) &&
          (await readPublicFile(temp, size)) === text,
      );
      await link(temp, path);
    } finally {
      if (original) {
        same(root, await parent(temp));
        same(original, await lstat(temp, { bigint: true }));
        await unlink(temp);
      }
    }
    same(root, await parent(path));
    same(original, await lstat(path, { bigint: true }));
    safe((await readCheckpointFile(path)) === text);
  };
}
