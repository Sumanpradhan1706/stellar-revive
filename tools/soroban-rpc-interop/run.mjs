import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { tracker, Failure } from './diagnostics.mjs';
import { fixture, hash, payment } from './policy.mjs';
import { image, runtime } from './runtime.mjs';
import { experiment, isolated, initial, readback } from './experiment.mjs';

const protocol = Number(process.argv[2]);
const ref = image(protocol);
if (process.argv[3] === 'image') {
  process.stdout.write(ref);
  process.exit(0);
}
const {
  GITHUB_SHA: sha,
  GITHUB_RUN_ID: run,
  GITHUB_RUN_ATTEMPT: attempt,
  GITHUB_REPOSITORY: repository,
  GITHUB_ACTIONS,
  RUNNER_OS,
  RUNNER_ARCH,
} = process.env;
assert(
  GITHUB_ACTIONS === 'true' &&
    RUNNER_OS === 'Linux' &&
    RUNNER_ARCH === 'X64' &&
    repository === 'Sumanpradhan1706/stellar-revive',
);
assert(
  /^[a-f0-9]{40}$/.test(sha) &&
    /^[1-9]\d{0,19}$/.test(run) &&
    /^[1-9]\d{0,19}$/.test(attempt),
);
assert.equal(process.version, 'v24.15.0');
const name = 'sr4-' + run + '-' + attempt + '-' + protocol;
const dir = '.tmp/rpc-interop/' + name;
mkdirSync('.tmp/rpc-interop', { recursive: true });
mkdirSync(dir);
const binding = {
  sha,
  run,
  attempt,
  repository,
  protocol,
  nonce: randomBytes(16).toString('hex'),
};

const trace = tracker(protocol),
  controller = new globalThis.AbortController();
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => controller.abort());
const encode = (r) => Buffer.from(JSON.stringify(r) + '\n');
let report;
function save(data, ctx) {
  trace.at('publication');
  const bytes = encode(data);
  assert(bytes.length <= 2097152);
  writeFileSync(dir + '/report.json', bytes, { flag: 'wx' });
  const saved = readFileSync(dir + '/report.json');
  assert(bytes.equals(saved));
  if (ctx) {
    trace.at('verification');
    readback(saved, ctx);
  }
  trace.at('publication');
  writeFileSync(dir + '/SHA256SUMS', hash(saved) + '  report.json\n', {
    flag: 'wx',
  });
  appendFileSync(process.env.GITHUB_OUTPUT, 'evidence=' + name + '\n');
}
try {
  const wasm = payment(
    readFileSync('contracts/target/wasm32v1-none/release/payment.wasm'),
  );
  trace.at('credentials');
  const f = fixture('SR4-' + randomBytes(32).toString('hex'), wasm);
  report = initial(binding, f);
  const env = runtime(name, protocol, f, undefined, trace, controller.signal);
  const witness = {
    snapshots: [],
    responses: [],
    commitments: env.commitments,
    cleanup: 'unverified',
  };
  env.witness = witness;
  const ctx = { binding, f, witness };
  await isolated(env, report, async () => {
    await experiment(f, env, report);
    trace.at('verification');
    readback(encode(report), ctx, 'beforeCleanup');
  });
  trace.at('verification');
  if (controller.signal.aborted) throw new Failure('cancelled');
  readback(encode(report), ctx);
  save(report, ctx);
} catch (e) {
  process.exitCode = 1;
  const partial = {
    schema: 'sr4-failure-v1',
    binding,
    failure: trace.describe(e),
    cleanup: report?.cleanup ?? 'unverified',
    completedResponses:
      report?.rows.filter((row) => row.decoded || row.simulator).length ?? 0,
    accepted: false,
  };
  process.stdout.write(JSON.stringify(partial) + '\n');
  try {
    save(partial);
  } catch {
    process.stdout.write(
      JSON.stringify({ stage: 'publication', reason: 'exit' }) + '\n',
    );
  }
}
