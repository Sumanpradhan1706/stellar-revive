import {
  protocols,
  operations,
  accepted,
  compare,
  bind,
  hash,
} from './results.mjs';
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
const status = {
  run,
  digest,
  protocols: {},
  comparisons: 'pending',
  optionB: 'pending',
  rpc: 'unverified',
  core: 'unverified',
};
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

for (const protocol of protocols) {
  const exe = join(
    bin,
    `interop-${protocol}${process.platform === 'win32' ? '.exe' : ''}`,
  );
  const child = spawnSync(exe, [wasm], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 262145,
  });
  const result = {
    exit: child.status,
    signal: child.signal,
    comparisons: { results: { upload: 'missing', create: 'missing' } },
    optionB: { results: { upload: 'missing', create: 'missing' } },
    budget: (child.stderr ?? '')
      .split(/\r?\n/)
      .filter((line) => line.startsWith('protocol='))
      .slice(0, 4)
      .map((line) => line.slice(0, 512)),
  };
  status.protocols[protocol] = result;
  try {
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'probe failed');
    const evidence = JSON.parse(child.stdout);
    result.sha256 = bind(child.stdout, protocol, digest);
    writeFileSync(join(out, `p${protocol}.json`), child.stdout, { flag: 'wx' });
    for (const op of operations) {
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
for (const protocol of protocols) {
  const result = status.protocols[protocol];
  if (result.probe !== 'completed') continue;
  for (const group of ['comparisons', 'optionB']) {
    const experimental = group === 'optionB';
    const outcome = result[group];
    try {
      const file = join(out, group + '-' + protocol + '.json');
      assert.equal(
        hash(readFileSync(join(out, 'p' + protocol + '.json'))),
        result.sha256,
      );
      const tests = spawnSync(
        process.execPath,
        [
          'node_modules/pnpm/bin/pnpm.cjs',
          'exec',
          'vitest',
          'run',
          'packages/stellar-adapter/deployment.test.ts',
          '-t',
          (experimental ? 'option B' : 'host evidence') +
            ' (upload|create) CLI protocol ' +
            protocol +
            '$',
          '--reporter=default',
          '--reporter=json',
          '--outputFile.json=' + file,
        ],
        {
          env: {
            ...process.env,
            SR_R1_REPLAY: '0',
            SR_R2_REPLAY: '0',
            SR_OPTION_B: experimental ? '1' : '0',
            SR_HOST_EVIDENCE: '1',
            SR_VERIFY_DEPLOYMENT: '1',
            SR_HOST_RUN: run,
            SR_HOST_SHA256: result.sha256,
          },
          timeout: 120000,
          stdio: 'inherit',
        },
      );
      outcome.exit = tests.status;
      outcome.signal = tests.signal;
      if (tests.error) throw tests.error;
      const report = JSON.parse(readFileSync(file, 'utf8'));
      Object.assign(outcome, compare(protocol, report, experimental));
    } catch (error) {
      outcome.reason = String(error.message).slice(0, 512);
    }
    process.stdout.write(JSON.stringify({ protocol, [group]: outcome }) + '\n');
    save();
  }
}
status.optionB = { verified: accepted(status, 'optionB') };
status.comparisons = { verified: accepted(status) };
save();
assert(
  status.comparisons.verified,
  'Both protocols and all four exact CLI comparisons must pass',
);
assert(
  status.optionB.verified,
  'All four experimental Option B comparisons must pass',
);
