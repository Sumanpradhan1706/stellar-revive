import { lstat, mkdir, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { attemptRecord, type AttemptStore } from '@stellar-revive/core';
import { validClassicAddress } from '@stellar-revive/stellar-adapter';

import type { BigIntStats } from 'node:fs';
function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}
async function existing(
  path: string,
  address: string,
  expected?: { stat: BigIntStats; body: string },
) {
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size > 1024n ||
    (expected && !sameFile(stat, expected.stat))
  )
    return 'corrupt' as const;
  const file = await open(path, 'r');
  try {
    if (!sameFile(stat, await file.stat({ bigint: true })))
      return 'corrupt' as const;
    const buffer = Buffer.alloc(1025);
    const { bytesRead } = await file.read(buffer);
    if (
      BigInt(bytesRead) !== stat.size ||
      (expected &&
        !buffer.subarray(0, bytesRead).equals(Buffer.from(expected.body)))
    )
      return 'corrupt' as const;
    attemptRecord(
      new TextDecoder('utf8', { fatal: true }).decode(
        buffer.subarray(0, bytesRead),
      ),
      address,
    );
    return 'pending' as const;
  } catch {
    return 'corrupt' as const;
  } finally {
    await file.close();
  }
}

// The immutable reservation survives every outcome, including process death.
export function localAttempts(root = resolve('.revive')): AttemptStore {
  function key(address: string) {
    if (!validClassicAddress(address)) throw new Error('Unsafe attempt key.');
    return join(root, 'testnet-' + address + '.json');
  }
  async function directory() {
    const stat = await lstat(root, { bigint: true });
    if (!stat.isDirectory()) throw new Error('Invalid state directory.');
    return stat;
  }
  return {
    async check(address) {
      const path = key(address);
      try {
        await directory();
        return await existing(path, address);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return 'available';
        throw error;
      }
    },
    async reserve(attempt) {
      const { address, network, project, id } = attempt;
      if (network !== 'testnet') throw new Error('Unsafe attempt key.');
      const path = key(address);
      const data = attemptRecord(
        JSON.stringify({
          version: 1,
          network,
          project,
          id,
          address,
          status: 'reserved',
          createdAt: new Date().toISOString(),
        }),
        address,
      );
      await mkdir(root, { recursive: true, mode: 0o700 });
      const parent = await directory();
      let file;
      try {
        file = await open(path, 'wx', 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
          return existing(path, address);
        throw error;
      }
      const body = JSON.stringify(data) + '\n';
      let stat: BigIntStats;
      try {
        stat = await file.stat({ bigint: true });
        if (!stat.isFile() || !sameFile(parent, await directory()))
          throw new Error('Unsafe reservation.');
        await file.writeFile(body);
        await file.sync();
      } finally {
        await file.close();
      }
      return {
        async verify() {
          return (
            sameFile(parent, await directory()) &&
            (await existing(path, address, { stat, body })) === 'pending' &&
            sameFile(parent, await directory()) &&
            sameFile(stat, await lstat(path, { bigint: true }))
          );
        },
      };
    },
  };
}
