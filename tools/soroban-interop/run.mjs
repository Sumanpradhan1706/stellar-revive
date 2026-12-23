import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import assert from 'node:assert/strict';

const wasm = '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm';
const digest =
  'a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b';
const root = '.tmp/soroban-interop';
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, 'run-'));
const run = basename(out);
process.stdout.write(`Host evidence directory ${out}\n`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
const status = { run, digest, protocols: {}, comparisons: 'pending' };
const save = () =>
  writeFileSync(
    join(out, 'status.json'),
    JSON.stringify(status, null, 2) + '\n',
  );
save();
const bytes = readFileSync(wasm);
assert.equal(bytes.length, 4336);
assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
const bin = join(
  process.env.CARGO_TARGET_DIR ?? 'tools/soroban-interop/target',
  'debug',
);
const required = [];
for (const protocol of [27, 30]) {
  const exe = join(
    bin,
    `interop-${protocol}${process.platform === 'win32' ? '.exe' : ''}`,
  );
  const child = spawnSync(exe, [wasm], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 262145,
  });
  const result = { exit: child.status, signal: child.signal };
  status.protocols[protocol] = result;
  try {
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'probe failed');
    const evidence = JSON.parse(child.stdout);
    assert.equal(evidence.protocol, protocol);
    assert.equal(evidence.digest, digest);
    writeFileSync(join(out, `p${protocol}.json`), child.stdout, { flag: 'wx' });
    for (const op of ['upload', 'create']) {
      const { record, enforce } = evidence[op];
      process.stdout.write(
        JSON.stringify({
          protocol,
          op,
          instructions: [record.instructions, enforce.instructions],
          fees: [record.fee, enforce.fee],
          identical: record.transactionData === enforce.transactionData,
        }) + '\n',
      );
      required.push(`host evidence ${op} CLI protocol ${protocol}`);
    }
    result.probe = 'completed';
  } catch (error) {
    result.probe = 'failed';
    result.reason = String(error.message).slice(0, 1024);
    result.stderr = (child.stderr ?? '').slice(0, 65536);
    process.stderr.write(
      `Protocol ${protocol} failed: ${result.reason}\n${result.stderr}\n`,
    );
  }
  save();
}
assert(
  Object.values(status.protocols).every((r) => r.probe === 'completed') &&
    required.length === 4,
  'Both protocol probes are required',
);
const file = join(out, 'checks.json');
const tests = spawnSync(
  process.execPath,
  [
    'node_modules/pnpm/bin/pnpm.cjs',
    'exec',
    'vitest',
    'run',
    'packages/stellar-adapter/deployment.test.ts',
    '-t',
    'host evidence',
    '--reporter=default',
    '--reporter=json',
    '--outputFile.json=' + file,
  ],
  {
    env: { ...process.env, SR_HOST_EVIDENCE: '1', SR_HOST_RUN: run },
    timeout: 120000,
    stdio: 'inherit',
  },
);
status.comparisons = {
  exit: tests.status,
  signal: tests.signal,
  verified: false,
};
save();
if (tests.error) throw tests.error;
assert.equal(tests.status, 0);
const report = JSON.parse(readFileSync(file, 'utf8'));
const passed = report.testResults
  .flatMap((s) => s.assertionResults)
  .filter((t) => t.status === 'passed')
  .map((t) => t.title);
assert.deepEqual(passed.sort(), required.sort());
status.comparisons = { exit: 0, verified: true, passed };
save();
