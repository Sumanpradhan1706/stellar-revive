import { createHash, randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, opendir, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  decodeRecord,
  encodeRecord,
  checksum,
  type Journal,
  type Snapshot,
  type TransactionAttempt,
} from '@stellar-revive/core';
import { transactionAdapter as adapter } from '@stellar-revive/stellar-adapter';

function check(value: unknown): asserts value {
  if (!value)
    throw new Error('Transaction journal unavailable or inconsistent.');
}
function identity(stat: BigIntStats) {
  check(stat.ino);
  return stat.dev + '-' + stat.ino;
}
async function directory(path: string) {
  const stat = await lstat(path, { bigint: true });
  check(
    stat.isDirectory() &&
      (process.platform === 'win32' || (stat.mode & 0o022n) === 0n),
  );
  return identity(stat);
}
async function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
async function read(path: string) {
  const before = await lstat(path, { bigint: true });
  check(
    before.isFile() &&
      before.nlink === 1n &&
      before.size <= 16384n &&
      (process.platform === 'win32' || (before.mode & 0o022n) === 0n),
  );
  const file = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await file.stat({ bigint: true });
    check(
      identity(stat) === identity(before) &&
        stat.size === before.size &&
        stat.nlink === 1n,
    );
    const bytes = Buffer.alloc(16385);
    let n = 0;
    while (n < bytes.length) {
      const { bytesRead } = await file.read(bytes, n, bytes.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const after = await lstat(path, { bigint: true });
    check(
      BigInt(n) === before.size &&
        after.size === before.size &&
        after.nlink === 1n &&
        after.ctimeNs === before.ctimeNs &&
        identity(after) === identity(before),
    );
    return {
      text: new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(
        bytes.subarray(0, n),
      ),
      id: identity(after),
    };
  } finally {
    await file.close();
  }
}
const slot = (number: number) => String(number).padStart(6, '0');
const cap = 2048;
export function transactionJournal(base = resolve('.revive')): Journal {
  const root = join(base, 'transactions');
  function folder(address: string) {
    check(adapter.valid(address));
    return join(root, 'testnet-' + address);
  }
  async function parents(address: string, create = false) {
    const ids: string[] = [];
    for (const path of [base, root, folder(address)]) {
      if (create) {
        try {
          await mkdir(path, { mode: 0o700 });
          await syncDirectory(join(path, '..'));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      } else if (!(await exists(path))) return;
      ids.push(await directory(path));
    }
    return ids.join('/');
  }
  async function catalog() {
    const addresses: string[] = [];
    if (!(await exists(base))) return addresses;
    const baseId = await directory(base);
    if (!(await exists(root))) return addresses;
    const rootId = await directory(root);
    for await (const item of await opendir(root)) {
      const address = item.name.slice(8);
      check(
        addresses.length < 256 &&
          item.isDirectory() &&
          item.name === 'testnet-' + address &&
          adapter.valid(address),
      );
      const path = folder(address);
      await directory(path);
      // A moved history must not make the original source appear unused.
      const first = join(path, slot(1));
      if (await exists(first)) {
        await directory(first);
        decodeRecord(
          (await read(join(first, 'record.json'))).text,
          address,
          undefined,
          adapter,
        );
      }
      addresses.push(address);
    }
    check(
      baseId === (await directory(base)) && rootId === (await directory(root)),
    );
    return addresses;
  }
  async function scan(address: string, hash?: string) {
    const parent = await parents(address);
    if (!parent)
      return {
        count: 0,
        entries: 0,
        latest: undefined,
        found: undefined,
        parent,
      };
    const source = folder(address);
    const claims = new Set<string>(),
      ids = new Set<string>(),
      hashes = new Set<string>();
    let count = 0,
      entries = 0;
    for await (const entry of await opendir(source)) {
      check(++entries <= cap * 2 && entry.isDirectory());
      if (/^claim-\d{6}$/.test(entry.name)) {
        claims.add(entry.name.slice(6));
        continue;
      }
      check(/^\d{6}$/.test(entry.name) && Number(entry.name) > 0);
      check(++count <= cap);
    }
    const chain = createHash('sha256');
    let latest: Snapshot | undefined, found: Snapshot | undefined;
    for (let n = 1; n <= count; n++) {
      const dir = join(source, slot(n));
      const id = await directory(dir);
      for await (const item of await opendir(dir))
        check(item.name === 'record.json' && item.isFile());
      const { text, id: file } = await read(join(dir, 'record.json'));
      const record: TransactionAttempt = decodeRecord(
        text,
        address,
        latest?.record,
        adapter,
      );
      if (record.state === 'reserved') {
        check(
          claims.delete(slot(n)) &&
            !ids.has(record.id) &&
            !hashes.has(record.hash),
        );
        const claim = join(source, 'claim-' + slot(n));
        await directory(claim);
        for await (const item of await opendir(claim)) check(!item);
        ids.add(record.id);
        hashes.add(record.hash);
      }
      check(id === (await directory(dir)));
      latest = {
        record,
        token: chain
          .update(JSON.stringify([parent, n, id, file, checksum(record)]))
          .copy()
          .digest('hex'),
      };
      if (record.hash === hash) found = latest;
    }
    check(!claims.size && parent === (await parents(address)));
    return { count, entries, latest, found, parent };
  }
  async function verify(snapshot: Snapshot) {
    await catalog();
    const { latest } = await scan(snapshot.record.intent.sourceAddress);
    check(
      latest &&
        latest.token === snapshot.token &&
        checksum(latest.record) === checksum(snapshot.record),
    );
  }
  return {
    verify,
    async latest(address) {
      const sources = await catalog();
      check(sources.includes(address) || sources.length < 256);
      return (await scan(address)).latest;
    },
    async find(hash) {
      check(/^[a-f0-9]{64}$/.test(hash));
      let match: Snapshot | undefined;
      for (const address of await catalog()) {
        const { found } = await scan(address, hash);
        if (found) {
          check(!match);
          match = found;
        }
      }
      return match;
    },
    async append(previous, record) {
      const address = record.intent.sourceAddress;
      const data = encodeRecord(record);
      decodeRecord(data, address, previous?.record, adapter);
      const parent = await parents(address, true);
      await catalog();
      const { count, latest } = await scan(address);
      // Leave room to commit dispatch, acknowledgement and confirmation.
      if (record.state === 'reserved') check(count <= cap - 4);
      check(count < cap && latest?.token === previous?.token);
      const dir = folder(address);
      // Only a complete, non-empty directory may occupy the next numbered slot.
      // Competing renames into the same non-empty target cannot overwrite it.
      const stage = join(base, 'transaction-stage-' + randomUUID()),
        dest = join(dir, slot(count + 1));
      await mkdir(stage, { mode: 0o700 });
      const id = await directory(stage);
      const file = await open(join(stage, 'record.json'), 'wx', 0o600);
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      await syncDirectory(stage);
      check(
        parent === (await parents(address)) &&
          id === (await directory(stage)) &&
          !(await exists(dest)),
      );
      if (previous) await verify(previous);
      check((await read(join(stage, 'record.json'))).text === data);
      if (record.state === 'reserved') {
        // A missing reservation slot leaves an unmatched durable claim.
        await mkdir(join(dir, 'claim-' + slot(count + 1)), { mode: 0o700 });
        await syncDirectory(dir);
      }
      check(
        parent === (await parents(address)) &&
          id === (await directory(stage)) &&
          !(await exists(dest)),
      );
      await rename(stage, dest);
      await syncDirectory(base);
      await syncDirectory(dir);
      const saved = (await scan(address)).latest;
      check(
        saved &&
          parent === (await parents(address)) &&
          id === (await directory(dest)) &&
          checksum(saved.record) === checksum(record),
      );
      return saved;
    },
  };
}
