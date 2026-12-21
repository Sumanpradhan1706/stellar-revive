import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { mkdir, open, lstat, link, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  artifactDigest,
  loadPlan,
  transactionIntent,
  prepareTransaction,
  verifyPrepared,
  prepareChangeTrust,
  changeTrustIntent,
  trustlineQuery,
  type TransactionAdapter,
  type SigningProvider,
  type GuardedTransaction,
} from '@stellar-revive/core';
import type { Command } from 'commander';
import type { CliIO } from './cli.js';
import { readBindings } from './inspect.js';

const directory = '.stellar-transactions';
async function localPath(
  path: string,
  suffix: '.prepared.json' | '.signed.xdr',
  create = false,
) {
  if (!path.startsWith(directory + '/') || !path.endsWith(suffix))
    throw new Error();
  const stem = path.slice(directory.length + 1, -suffix.length);
  if (
    !/^[a-z][a-z0-9_-]{0,47}$/.test(stem) ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(stem)
  )
    throw new Error();
  await promisify(execFile)('git', ['check-ignore', '-q', '--', path]);
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const parent = await lstat(directory, { bigint: true });
  if (!parent.isDirectory()) throw new Error();
  return parent;
}
function sameFile(a: BigIntStats, b: BigIntStats) {
  if (a.dev !== b.dev || a.ino !== b.ino || !a.ino) throw new Error();
}
async function checkParent(parent: BigIntStats) {
  const current = await lstat(directory, { bigint: true });
  if (!current.isDirectory()) throw new Error();
  sameFile(parent, current);
}

// Publish only a complete file. link fails if the destination already exists.
async function publish(path: string, parent: BigIntStats, source: string) {
  const temp = directory + '/tmp-' + randomUUID() + '.prepared.json';
  sameFile(parent, await localPath(temp, '.prepared.json'));
  const file = await open(temp, 'wx', 0o600);
  const original = await file.stat({ bigint: true }).catch(async (error) => {
    await file.close();
    throw error;
  });
  try {
    try {
      await checkParent(parent);
      if (!original.isFile() || original.nlink !== 1n) throw new Error();
      await file.writeFile(source);
      await file.sync();
    } finally {
      await file.close();
    }
    sameFile(parent, await localPath(path, '.prepared.json'));
    const written = await lstat(temp, { bigint: true });
    sameFile(original, written);
    if (
      written.nlink !== 1n ||
      written.size !== BigInt(Buffer.byteLength(source))
    )
      throw new Error();
    await link(temp, path);
  } finally {
    await checkParent(parent);
    sameFile(original, await lstat(temp, { bigint: true }));
    await unlink(temp);
  }
  await checkParent(parent);
  const published = await lstat(path, { bigint: true });
  sameFile(original, published);
  if (
    published.nlink !== 1n ||
    published.size !== BigInt(Buffer.byteLength(source))
  )
    throw new Error();
}
export async function checkDeploymentOutput(path: string) {
  await localPath(path, '.prepared.json', true);
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Destination exists.');
}
export async function publishDeployment(path: string, source: string) {
  if (Buffer.byteLength(source) > 512 * 1024) throw new Error();
  await publish(path, await localPath(path, '.prepared.json', true), source);
}
export async function readDeployment(path: string, signed: boolean) {
  return read(path, signed, true);
}
async function read(path: string, signed: boolean, deployment = false) {
  const parent = await localPath(
    path,
    signed ? '.signed.xdr' : '.prepared.json',
  );
  const before = await lstat(path, { bigint: true });
  const limit = deployment ? 512 * 1024 : signed ? 4096 : 16384;
  if (!before.isFile() || before.nlink !== 1n || before.size > limit)
    throw new Error();
  const file = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await file.stat({ bigint: true });
    if (
      stat.ino !== before.ino ||
      stat.dev !== before.dev ||
      stat.size !== before.size ||
      stat.nlink !== 1n
    )
      throw new Error();
    const bytes = Buffer.alloc(limit + 1);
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
    await checkParent(parent);
    const after = await lstat(path, { bigint: true });
    sameFile(before, after);
    if (
      BigInt(used) !== stat.size ||
      after.nlink !== 1n ||
      after.size !== before.size ||
      after.ctimeNs !== before.ctimeNs ||
      after.mtimeNs !== before.mtimeNs
    )
      throw new Error();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(0, used),
    );
  } finally {
    await file.close();
  }
}
export function fileProvider(path: string): SigningProvider {
  return {
    readSigned: async () => (await read(path, true)).replace(/\r?\n$/, ''),
  };
}
export const readPrepared = (path: string) => read(path, false);
function output(
  io: CliIO,
  json: boolean,
  state: 'prepared' | 'signed-verified',
  artifact: GuardedTransaction,
  digest: string,
) {
  const { intent, evidence, hash, minTime, maxTime } = artifact;
  const report = {
    state,
    intent,
    ...(artifact.version === 2
      ? {
          issuerFlags: artifact.evidence.issuerFlags,
          issuerApprovalRequired: Boolean(artifact.evidence.issuerFlags & 1),
        }
      : {}),
    ledger: evidence.ledger,
    nextSequence: String(BigInt(evidence.sequence) + 1n),
    minTime,
    maxTime,
    hash,
    digest,
    submitted: false,
  };
  io.out(
    json
      ? JSON.stringify(report) + '\n'
      : [
          'Testnet ' +
            intent.operation +
            ' | ' +
            state +
            ' | ' +
            intent.project,
          'Source: ' + intent.source + ' ' + intent.sourceAddress,
          ...(intent.operation === 'CreateAccount'
            ? [
                'Destination: ' +
                  intent.destination +
                  ' ' +
                  intent.destinationAddress,
                'Starting stroops: ' +
                  intent.startingStroops +
                  ' | Max fee stroops: ' +
                  intent.maxFeeStroops,
              ]
            : [
                'Asset: ' + intent.code + ' | Issuer: ' + intent.issuerAddress,
                'Limit (10^-7 units): ' +
                  intent.limitUnits +
                  ' | Max fee stroops: ' +
                  intent.maxFeeStroops,
                'Issuer flags: ' +
                  report.issuerFlags +
                  ' | Approval required: ' +
                  report.issuerApprovalRequired,
              ]),
          'Next sequence: ' +
            report.nextSequence +
            ' | Ledger: ' +
            report.ledger,
          'Validity (Unix seconds): ' + minTime + ' to ' + maxTime,
          'Transaction hash: ' + hash,
          'Artifact SHA-256: ' + digest,
          'No transaction submitted.',
          '',
        ].join('\n'),
  );
}
const now = () => Math.floor(Date.now() / 1000);
export function transactionCommands(
  program: Command,
  io: CliIO,
  injected?: TransactionAdapter['source'],
) {
  const adapter = async () =>
    (await import('@stellar-revive/stellar-adapter')).transactionAdapter;
  function once(value: string, previous?: string) {
    if (previous !== undefined)
      throw new Error('Duplicate transaction option.');
    return value;
  }
  program
    .command('prepare-transaction')
    .description(
      'Prepare unsigned Testnet CreateAccount or ChangeTrust XDR from read-only evidence.',
    )
    .argument('<blueprint>')
    .requiredOption('--bindings <path>', 'Public bindings', once)
    .requiredOption('--source <name>', 'Declared source', once)
    .option(
      '--operation <operation>',
      'create-account (default) or change-trust',
      once,
    )
    .option('--asset <name>', 'Declared asset for change-trust', once)
    .option(
      '--limit <amount>',
      'Explicit positive decimal asset limit for change-trust',
      once,
    )
    .option('--destination <name>', 'Declared destination', once)
    .option('--starting-balance <xlm>', 'Exact test XLM', once)
    .requiredOption('--max-fee-stroops <fee>', 'Maximum fee in stroops', once)
    .requiredOption('--valid-for-seconds <seconds>', '30 to 300 seconds', once)
    .requiredOption(
      '--out <path>',
      'New .stellar-transactions/<name>.prepared.json',
      once,
    )
    .option('--json', 'Report as JSON')
    .action(
      async (
        file: string,
        opts: {
          bindings: string;
          source: string;
          operation?: string;
          asset?: string;
          limit?: string;
          destination?: string;
          startingBalance?: string;
          maxFeeStroops: string;
          validForSeconds: string;
          out: string;
          json: boolean;
        },
      ) => {
        try {
          if (!/^[1-9][0-9]{1,2}$/.test(opts.validForSeconds))
            throw new Error();
          const a = await adapter();
          const {
            source: logicalSource,
            destination,
            startingBalance,
            maxFeeStroops,
          } = opts;
          const plan = await loadPlan(file);
          const bindings = await readBindings(opts.bindings);
          const common = {
            source: logicalSource,
            maxFeeStroops,
            validForSeconds: Number(opts.validForSeconds),
          };
          const mode = opts.operation ?? 'create-account';
          let intent;
          if (
            mode === 'change-trust' &&
            opts.asset &&
            opts.limit &&
            destination === undefined &&
            startingBalance === undefined
          )
            intent = changeTrustIntent(
              plan,
              bindings,
              { ...common, asset: opts.asset, limit: opts.limit },
              a.valid,
            );
          else if (
            mode === 'create-account' &&
            destination &&
            startingBalance &&
            opts.asset === undefined &&
            opts.limit === undefined
          )
            intent = transactionIntent(
              plan,
              bindings,
              { ...common, destination, startingBalance },
              a.valid,
            );
          else throw new Error();
          const path = opts.out;
          const parent = await localPath(path, '.prepared.json', true);
          if (
            await lstat(path).catch((e) => {
              if (e.code !== 'ENOENT') throw e;
              return null;
            })
          )
            throw new Error();
          const prepared =
            intent.operation === 'ChangeTrust'
              ? prepareChangeTrust(
                  intent,
                  injected
                    ? await injected(intent.sourceAddress)
                    : await (
                        await import('@stellar-revive/stellar-adapter')
                      ).trustEvidence(trustlineQuery(intent)),
                  now(),
                  a,
                )
              : prepareTransaction(
                  intent,
                  await (injected ?? a.source)(intent.sourceAddress),
                  now(),
                  a,
                );
          const source = JSON.stringify(prepared) + '\n';
          await publish(path, parent, source);
          output(io, opts.json, 'prepared', prepared, artifactDigest(source));
        } catch {
          throw new Error(
            'Preparation failed. Check selections, policy, fresh Testnet evidence and a new ignored output path.',
          );
        }
      },
    );
  program
    .command('verify-transaction')
    .description('Verify externally signed Testnet XDR offline.')
    .argument('<prepared-file>')
    .requiredOption('--signed <path>', 'Local .signed.xdr file', once)
    .requiredOption('--digest <sha256>', 'Trusted preparation digest', once)
    .option('--json', 'Report as JSON')
    .action(
      async (
        file: string,
        opts: { signed: string; digest: string; json: boolean },
      ) => {
        try {
          const source = await read(file, false);
          if (artifactDigest(source) !== opts.digest) throw new Error();
          const a = await adapter();
          const signed = await fileProvider(opts.signed).readSigned();
          const verified = verifyPrepared(
            source,
            opts.digest,
            signed,
            now(),
            a,
          );
          output(io, opts.json, 'signed-verified', verified, opts.digest);
        } catch {
          throw new Error(
            'Verification failed. Check local files, original digest, expiry and signature.',
          );
        }
      },
    );
}
