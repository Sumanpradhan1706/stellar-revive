// Deliberately no exports, CLI payload, endpoint, key, or account input.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, linkSync } from 'node:fs';
import process from 'node:process';
import {
  fixture,
  hash,
  enc,
  decode,
  payment,
  x,
} from '../soroban-rpc-interop/policy.mjs';
import {
  docker,
  image,
  isolation,
  environment,
  pins,
  runtime,
  response,
  parse,
} from '../soroban-rpc-interop/runtime.mjs';
import { tracker } from '../soroban-rpc-interop/diagnostics.mjs';
import {
  binding,
  endpoint,
  experiment,
  guarded,
  oneShot,
  verifyReport,
} from './flow.mjs';
import { failureSummary, verifyFailure } from './evidence.mjs';
import { sdk } from './prepare.mjs';

async function main() {
  const p = Number(process.argv[2]);
  const context = binding(process.env, p);
  assert.equal(process.argv.length, 3);
  assert.equal(process.version, 'v24.15.0');
  assert.equal(process.platform, 'linux');
  assert.equal(process.arch, 'x64');
  const controller = new globalThis.AbortController();
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, () => controller.abort());
  const signal = controller.signal;
  const nonce = randomBytes(16).toString('hex');
  const dir = '.tmp/r4c/' + context.run + '-' + p;
  mkdirSync('.tmp/r4c', { recursive: true });
  mkdirSync(dir);
  const expected = { context: { ...context }, nonce };
  const report = {
    schema: 'sr4c-application-v2',
    context,
    nonce,
    phase: 'dependencies',
    snapshots: [],
    operations: [],
    cleanup: 'unverified',
    complete: false,
  };
  const name = 'sr4-' + context.run + '-1-' + p;
  let env, container;
  const trace = tracker(p);
  await guarded(
    report,
    async () => {
      const wasm = payment(
        readFileSync('contracts/target/wasm32v1-none/release/payment.wasm'),
      );
      report.wasm = hash(wasm);
      const f = fixture('SR4-' + randomBytes(32).toString('hex'), wasm);
      report.phase = 'image';
      assert.equal(image(p), 'stellar/quickstart@sha256:' + pins[p].image);
      docker(
        ['pull', '--quiet', '--platform', 'linux/amd64', image(p)],
        undefined,
        120000,
      );
      report.phase = 'isolation';
      // Pin all exec calls, including inherited snapshot code, to this container ID.
      const run = (args, input, ms) => {
        if (args[0] === 'run') {
          const id = String(docker(args, input, ms)).trim();
          assert.match(id, /^[a-f0-9]{64}$/);
          container = id;
          return id;
        }
        if (args[0] === 'inspect') {
          assert(container && args[1] === name);
          args[1] = container;
        }
        if (args[0] === 'exec' || args[0] === 'rm') {
          assert(container && args[2] === name);
          args[2] = container;
        }
        return docker(args, input, ms);
      };
      env = runtime(name, p, f, run, trace, signal);
      function inspect() {
        const [c] = JSON.parse(docker(['inspect', container]));
        assert.equal(c.Id, container);
        assert.equal(c.Name, '/' + name);
        assert.equal(c.Image, 'sha256:' + pins[p].config);
        assert.equal(c.State.Running, true);
        isolation(c, pins[p]);
        environment(c.Config.Env, pins[p]);
      }
      const curl = [
        'curl',
        '-q',
        '--noproxy',
        '*',
        '--proto',
        '=http',
        '--max-time',
        '5',
        '--max-filesize',
        '262144',
        '--silent',
        '--fail',
        '--retry',
        '0',
      ];
      function exec(args, input, ms = 12000) {
        signal.throwIfAborted();
        assert(ms > 0);
        return docker(
          ['exec', '-i', container, ...args],
          input,
          Math.min(12000, ms),
        );
      }
      let ordinal = 0;
      const seal = oneShot(),
        submit = oneShot();
      let pending;
      const io = {
        start() {
          const profile = env.start();
          inspect();
          return profile;
        },
        snapshot: env.snapshot,
        read(method, params, ms) {
          const id = ++ordinal;
          const reply = exec(
            [
              ...curl,
              '-H',
              'Content-Type: application/json',
              '--data-binary',
              '@-',
              endpoint(method),
            ],
            JSON.stringify({ jsonrpc: '2.0', method, id, params }),
            ms,
          );
          return response(reply, id, method, 'application', p);
        },
        seal(tx) {
          inspect();
          signal.throwIfAborted();
          seal(tx.kind);
          const key = sdk.Keypair.fromRawEd25519Seed(
            Buffer.from(hash(f.passphrase), 'hex'),
          );
          assert.equal(key.publicKey(), f.source);
          const digest = Buffer.from(tx.id, 'hex');
          const signature = key.signDecorated(digest);
          const envelope = x.TransactionEnvelope.envelopeTypeTx(
            new x.TransactionV1Envelope({
              tx: tx.body,
              signatures: [signature],
            }),
          );
          const wire = enc(envelope),
            v = decode('TransactionEnvelope', wire).v1;
          assert.equal(enc(v.tx), enc(tx.body));
          assert.equal(v.signatures.length, 1);
          assert(
            sdk.Keypair.fromPublicKey(f.source).verify(
              digest,
              v.signatures[0].signature,
            ),
          );
          pending = {
            kind: tx.kind,
            digest: hash(wire),
            expiry: Number(tx.body.cond.timeBounds.maxTime),
          };
          return wire;
        },
        resume(token) {
          assert.match(token, /^[1-9]\d*\.[1-9]\d*$/);
          const actual = String(
            exec([
              'bash',
              '-ec',
              `set -eu
read -r p born < /tmp/validator.pid
[[ "$p.$born" = "$1" ]]
test "$(readlink /proc/$p/exe)" = /usr/bin/stellar-core
test "$(awk '{print $22}' /proc/$p/stat)" = "$born"
test "$(awk '{print $3}' /proc/$p/stat)" = T
kill -CONT "$p"
echo "$p.$born"`,
              'resume',
              token,
            ]),
          ).trim();
          assert.equal(actual, token);
          pending.token = token;
        },
        apply(wire, attempt) {
          assert.equal(hash(wire), pending.digest);
          submit(pending.kind);
          const info = parse(
            exec([...curl, 'http://127.0.0.1:11626/info']),
          ).info;
          assert.equal(info.network, f.passphrase);
          assert.equal(info.ledger.version, p);
          assert.equal(info.state, 'Synced!');
          assert(
            Math.floor(Date.now() / 1000) < pending.expiry &&
              info.ledger.closeTime < pending.expiry,
          );
          inspect();
          const actual = String(
            exec([
              'bash',
              '-ec',
              `set -eu
read -r p born < /tmp/validator.pid
[[ "$p.$born" = "$1" ]]
test "$(readlink /proc/$p/exe)" = /usr/bin/stellar-core
test "$(awk '{print $22}' /proc/$p/stat)" = "$born"
test "$(awk '{print $3}' /proc/$p/stat)" != T
echo "$p.$born"`,
              'check',
              pending.token,
            ]),
          ).trim();
          assert.equal(actual, pending.token);
          assert(Math.floor(Date.now() / 1000) < pending.expiry);
          signal.throwIfAborted();
          pending = undefined;
          attempt();
          // URL encoding and read from stdin keep the signed bytes out of argv.
          return parse(
            exec(
              [
                ...curl,
                '--get',
                '--data-urlencode',
                'blob@-',
                'http://127.0.0.1:11626/tx',
              ],
              wire,
            ),
          );
        },
      };
      try {
        await experiment(f, p, io, report, signal, expected);
      } catch (e) {
        if (['isolation', 'snapshot'].includes(report.phase))
          report.infrastructureFailure = trace.describe(e);
        throw e;
      }
      signal.throwIfAborted();
    },
    () => {
      if (container) env.cleanup();
      else
        assert.equal(
          String(
            docker(['ps', '-aq', '--filter', 'name=^/' + name + '$']),
          ).trim(),
          '',
        );
    },
  );
  if (report.complete) {
    try {
      verifyReport(report, expected);
    } catch {
      report.complete = false;
      report.failure = { phase: 'evidence', reason: 'invalidEvidence' };
    }
  }
  const payload = report.complete ? report : failureSummary(report, expected);
  const text = JSON.stringify(payload) + '\n';
  assert(Buffer.byteLength(text) <= 65536);
  assert(
    !/SR4-[a-f0-9]{64}|\bS[A-Z2-7]{55}\b|"(?:seed|networkId|passphrase|signature|envelopeXdr|password|secret|token)"\s*:/.test(
      text,
    ),
  );

  const out = dir + '/report.json';
  // The artifact allowlist only sees a fully checked file. Hard linking cannot replace an existing path.
  const pendingFile = dir + '/.pending';
  writeFileSync(pendingFile, text, { flag: 'wx', mode: 0o600 });
  const saved = readFileSync(pendingFile, 'utf8');
  assert.equal(saved, text);
  (report.complete ? verifyReport : verifyFailure)(
    parse(Buffer.from(saved), 65536),
    expected,
  );
  linkSync(pendingFile, out);
  writeFileSync(dir + '/SHA256SUMS', hash(text) + '  report.json\n', {
    flag: 'wx',
  });
  if (!report.complete) process.exitCode = 1;
}
try {
  await main();
} catch {
  process.exitCode = 1;
  process.stderr.write('R4C initialization or evidence publication failed\n');
}
