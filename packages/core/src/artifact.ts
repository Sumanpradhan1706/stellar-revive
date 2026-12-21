import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { name, portableWasm } from './schema.js';

export const MAX_WASM_BYTES = 256 * 1024;

function safe(condition: unknown): asserts condition {
  if (!condition) throw new Error();
}

function same(a: BigIntStats, b: BigIntStats) {
  return a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
}
function unchanged(a: BigIntStats, b: BigIntStats) {
  safe(
    same(a, b) &&
      b.isFile() &&
      b.nlink === 1n &&
      a.size === b.size &&
      a.mtimeNs === b.mtimeNs &&
      a.ctimeNs === b.ctimeNs,
  );
}

async function snapshot(blueprint: string, path: string) {
  const base = resolve(blueprint);
  // The blueprint directory is the trust boundary. Check its canonical
  // location without requiring read access to every parent of the workspace.
  const root = dirname(base);
  const parts = path.split('/');
  const file = parts.pop()!;
  let current = root;
  const parents = new Map<string, BigIntStats>();
  async function directory(part: string) {
    current = join(current, part);
    const st = await lstat(current, { bigint: true });
    safe(
      st.isDirectory() &&
        !st.isSymbolicLink() &&
        (await realpath(current)) === current,
    );
    parents.set(current, st);
  }
  await directory('.');
  safe((await lstat(base)).isFile());
  for (const part of parts) await directory(part);
  const target = join(current, file);
  const initial = await lstat(target, { bigint: true });
  unchanged(initial, initial);
  safe(
    initial.size > 0n &&
      initial.size <= BigInt(MAX_WASM_BYTES) &&
      (await realpath(target)) === target,
  );
  const fd = await open(
    target,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    unchanged(initial, await fd.stat({ bigint: true }));
    const bytes = Buffer.alloc(Number(initial.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await fd.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    safe(offset === bytes.length - 1);
    for (const [parent, before] of parents) {
      const after = await lstat(parent, { bigint: true });
      safe(
        after.isDirectory() &&
          same(before, after) &&
          (await realpath(parent)) === parent,
      );
    }
    unchanged(initial, await lstat(target, { bigint: true }));
    unchanged(initial, await fd.stat({ bigint: true }));
    return bytes.subarray(0, offset);
  } finally {
    await fd.close();
  }
}

// Walk only section framing after native validation. Never instantiate or
// invoke the module, and never print untrusted custom-section payloads.
function metadata(bytes: Buffer) {
  let cursor = 8;
  function length(end: number) {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      safe(cursor < end);
      const byte = bytes[cursor++]!;
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) return n;
    }
    throw new Error();
  }
  let spec = false;
  let environment: Buffer | undefined;
  while (cursor < bytes.length) {
    const kind = bytes[cursor++];
    const size = length(bytes.length);
    const end = cursor + size;
    safe(end <= bytes.length);
    if (kind === 0) {
      const n = length(end);
      safe(cursor + n <= end);
      const tag = bytes.toString('latin1', cursor, cursor + n);
      cursor += n;
      if (tag === 'contractspecv0') {
        safe(!spec && cursor < end);
        spec = true;
      }
      if (tag === 'contractenvmetav0') {
        safe(!environment);
        environment = bytes.subarray(cursor, end);
      }
    }
    cursor = end;
  }
  // SCEnvMetaEntry interfaceVersion v0 is a discriminant and two uint32s.
  if (environment)
    safe(environment.length === 12 && environment.readUInt32BE() === 0);
  const protocol = environment?.readUInt32BE(4) ?? null;
  const preRelease = environment?.readUInt32BE(8) ?? null;
  return {
    specSection: spec,
    protocol,
    preRelease,
    compatibility:
      !spec || !environment
        ? 'missing-metadata'
        : protocol === 27 && preRelease === 0
          ? 'metadata-only'
          : 'unsupported-interface',
    deployability: 'unverified',
  } as const;
}

export async function inspectArtifact(
  blueprint: string,
  contract: string,
  path: string,
) {
  return (await readArtifact(blueprint, contract, path)).report;
}
export async function readArtifact(
  blueprint: string,
  contract: string,
  path: string,
) {
  if (
    !name.safeParse(contract).success ||
    path.length > 240 ||
    !portableWasm(path)
  )
    throw new Error('Invalid contract name or WASM path.');
  const relative = path.replace(/^\.\//, '');
  let bytes;
  try {
    bytes = await snapshot(blueprint, relative);
  } catch {
    throw new Error(
      'WASM unavailable: require a stable, single-link regular file of 1 to 262144 bytes under the blueprint directory.',
    );
  }
  try {
    safe(WebAssembly.validate(bytes));
    return {
      bytes,
      report: {
        contract,
        path: relative,
        byteLength: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        wasm: 'valid',
        soroban: metadata(bytes),
      },
    } as const;
  } catch {
    throw new Error('Malformed WebAssembly or Soroban metadata.');
  }
}
