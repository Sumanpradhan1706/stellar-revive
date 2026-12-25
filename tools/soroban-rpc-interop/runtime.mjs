import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { clock, Failure, tracker } from './diagnostics.mjs';
import { mkdtempSync, readFileSync } from 'node:fs';

import { URL } from 'node:url';
import { TextDecoder } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { hash, decode } from './policy.mjs';

export const pins = {
  27: {
    image: 'cdc51da353be3296b4ddf456878bb02356ec2b6f0ff45ddd7a5d9c6ec01e7270',
    config: '4c92cebdc1264bf2006a853df4d5bfb9776dd2d0abcdd5b0561157391265a1e0',
    revision: '9809fb451ce46e70784186788b617e3977fdbfbd',
    core: '27.1.0',
    rpc: '27.1.1',
    commit: '7e712815319140618b9be8cf0846701a6f9a2cbe',
    binaries: [
      '05fdd3a29d622c871d6536e0e4b777d5bff37ee7f18c2d6489842dfe2c58e602',
      '895bbab0de77ac0aeb0af6ffbb9870fed9796f3acb1431dbc7cc866e71b8785f',
    ],
  },
  30: {
    image: 'f8dd0c79f27b65a943e4038d4749189a2d28b11fbc573f0fd3b7cb44d81bf6c9',
    config: '30e0e1384bbd8ea54ace58d3524db08ecceaeb7a8a1188a12d9931dc89aabcb4',
    revision: '7d97eb9c6312bb276d2b61bc3aebb820ae664e72',
    core: '30.0.0',
    rpc: '30.0.1',
    commit: '6b6ec60c8bde5a93984b6290065d3882d384b25d',
    binaries: [
      'af5c4e1a37243814114108e3878e0b6172d4682f8e32d3c53b806f20d6d5fca2',
      '5fded02ba7c4b63a4b8086acd3f26d5ee08096d6217bf88da5690a1f78b3fd2e',
    ],
  },
};
export function image(protocol) {
  assert([27, 30].includes(protocol));
  return 'stellar/quickstart@sha256:' + pins[protocol].image;
}
const limit = 262144;
// JSON.parse alone silently overwrites duplicate keys, including escaped names.
export function parse(bytes, maximum = limit) {
  assert(bytes.length > 0 && bytes.length <= maximum);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const stack = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}[\]]/g)) {
    if (token === '{' || token === '[') {
      assert(stack.length < 48);
      stack.push(new Set());
    } else if (token === '}' || token === ']') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)),
        keys = stack.at(-1);
      assert(
        !keys.has(key) &&
          !['__proto__', 'constructor', 'prototype'].includes(key),
      );
      keys.add(key);
    }
  }
  return JSON.parse(text, (_, v, context) => {
    if (typeof v === 'number')
      assert(Number.isSafeInteger(v) && context.source === String(v));
    return v;
  });
}
let client;
export function docker(args, input, timeout = 12000) {
  client ??= mkdtempSync('/tmp/sr4-docker-');
  const r = spawnSync('docker', args, {
    env: { PATH: '/usr/bin:/bin', HOME: client, DOCKER_CONFIG: client },
    input,
    timeout,
    maxBuffer: limit + 4,
    killSignal: 'SIGKILL',
  });
  if (r.error || r.status !== 0)
    throw new Failure(
      r.error?.code === 'ETIMEDOUT' || r.status === 28
        ? 'timeout'
        : r.status === 7 && args[3] === 'curl'
          ? 'unavailable'
          : 'exit',
      r.status,
    );
  return r.stdout;
}
export function isolation(c, p) {
  const h = c.HostConfig;
  assert.equal(c.Image, 'sha256:' + p.config);
  assert.equal(
    c.Config.Labels['org.opencontainers.image.revision'],
    p.revision,
  );
  assert.equal(c.Config.User, '65534:65534');
  assert(
    !h.CapAdd?.length &&
      h.MemorySwap === h.Memory &&
      h.LogConfig?.Type === 'none' &&
      c.State.Running &&
      h.ReadonlyRootfs &&
      !h.Privileged &&
      h.NetworkMode === 'none',
  );
  assert.equal(h.NanoCpus, 2000000000);
  assert.equal(h.Memory, 4294967296);
  assert.equal(h.PidsLimit, 256);
  assert.deepEqual(h.CapDrop, ['ALL']);
  assert(
    h.SecurityOpt.some((s) =>
      ['no-new-privileges', 'no-new-privileges=true'].includes(s),
    ),
  );
  assert(
    !h.PublishAllPorts &&
      !Object.keys(h.PortBindings ?? {}).length &&
      !h.Binds?.length &&
      !h.Devices?.length,
  );
  assert(c.Mounts.every((m) => m.Type === 'tmpfs' && m.Destination === '/tmp'));
  assert.deepEqual(Object.keys(h.Tmpfs), ['/tmp']);
  for (const opt of ['rw', 'noexec', 'nosuid', 'nodev', 'size=2g', 'mode=1777'])
    assert(h.Tmpfs['/tmp'].split(',').includes(opt));
}
export function binaries(text, p) {
  assert.deepEqual(
    text
      .trim()
      .split('\n')
      .map((s) => s.split(' ')[0]),
    p.binaries,
  );
}
export function endpoint(method) {
  assert(
    [
      'getHealth',
      'getNetwork',
      'getVersionInfo',
      'getLatestLedger',
      'getLedgerEntries',
      'simulateTransaction',
    ].includes(method),
  );
  return 'http://127.0.0.1:8003/';
}
// Both reviewed health handlers return jrpc2.Error by value. Bridges can
// therefore serialize Error() including the numeric prefix. Match whole forms.
function serverFailure(error, method, phase, protocol) {
  if (
    !error ||
    typeof error !== 'object' ||
    Array.isArray(error) ||
    !Number.isInteger(error.code) ||
    error.code < -2147483648 ||
    error.code > 2147483647
  )
    throw new Failure('malformedError');
  const { code, message } = error;
  const fail = (reason) => {
    throw new Failure(reason, undefined, code);
  };
  if (
    typeof message !== 'string' ||
    !message.length ||
    Object.keys(error).some((k) => !['message', 'code', 'data'].includes(k))
  )
    fail('malformedError');
  if (code === -32602) fail('invalidParameters');
  if (code === -32601) fail('methodUnavailable');
  if (code !== -32603) fail('unsupportedServerError');
  if ([27, 30].includes(protocol) && !('data' in error)) {
    if (
      method === 'getHealth' &&
      ['initial-readiness', 'post-resume-readiness', 'frozen-health'].includes(
        phase,
      )
    ) {
      const prefix = '[-32603] ';
      const text = message.startsWith(prefix)
        ? message.slice(prefix.length)
        : message;
      if (text === 'data stores are not initialized')
        fail('startupUnavailable');
      if (text === 'data stores are not initialized: DB is empty')
        fail('ingestionUnavailable');
      if (
        /^latency \((?:\d+h)?(?:\d+m)?\d+s\) since last known ledger closed is too high \(>30s\)$/.test(
          text,
        )
      )
        fail('staleLedger');
    }
    if (
      method === 'getLatestLedger' &&
      phase === 'frozen-latest' &&
      [
        'could not get latest ledger sequence',
        'could not get latest ledger',
      ].includes(message)
    )
      fail('ledgerUnavailable');
  }
  fail('internalError');
}
export function response(bytes, id, method, phase, protocol) {
  let msg;
  try {
    msg = parse(bytes);
  } catch {
    throw new Failure('invalidEnvelope');
  }
  if (
    !msg ||
    typeof msg !== 'object' ||
    msg.jsonrpc !== '2.0' ||
    !Object.hasOwn(msg, 'id') ||
    Object.keys(msg).length !== 3 ||
    'error' in msg === 'result' in msg
  )
    throw new Failure('invalidEnvelope');
  if (msg.id !== id) throw new Failure('idMismatch');
  if ('error' in msg) serverFailure(msg.error, method, phase, protocol);
  return msg.result;
}
export async function until(
  tryOnce,
  ms,
  reason,
  signal,
  { now = clock, sleep = delay, end = now() + ms, trace } = {},
) {
  const max = Math.min(515, Math.ceil(ms / 350));
  for (let attempt = 1; attempt <= max && now() < end; attempt++) {
    if (signal?.aborted) throw new Failure('cancelled');
    trace?.poll(attempt, end);
    const result = tryOnce(attempt);
    if (signal?.aborted) throw new Failure('cancelled');
    if (now() >= end) break;
    if (result) return result;
    trace?.waiting();
    if (attempt < max)
      await sleep(Math.min(350, end - now()), undefined, { signal }).catch(
        () => {
          throw new Failure('cancelled');
        },
      );
  }
  throw reason instanceof Error ? reason : Error(reason);
}
function coreVersion(v, pin) {
  assert(
    typeof v === 'string' &&
      /^v?\d+\.\d+\.\d+(?:[-+ ][a-zA-Z0-9.+-]{1,65})?$/.test(v) &&
      v.replace(/^v/, '').split(/[-+ ]/)[0] === pin.core,
  );
}
export function identity(
  f,
  protocol,
  { network, version, health, latest, core },
  now,
) {
  const pin = pins[protocol];
  assert(network.passphrase === f.passphrase);
  assert(hash(network.passphrase) === f.network);
  assert(!network.friendbotUrl);
  assert(core.network === f.passphrase);
  for (const v of [
    network.protocolVersion,
    version.protocolVersion,
    latest.protocolVersion,
    core.ledger.version,
  ])
    assert.equal(v, protocol);
  assert(
    typeof version.version === 'string' &&
      /^v?\d+\.\d+\.\d+$/.test(version.version),
  );
  assert.equal(version.version.replace(/^v/, ''), pin.rpc);
  assert.equal(version.commitHash, pin.commit);
  for (const v of [core.build, version.captiveCoreVersion]) coreVersion(v, pin);
  assert.equal(core.state, 'Synced!');
  assert.equal(health.status, 'healthy');
  const header = decode('LedgerHeader', latest.headerXdr);
  assert.equal(hash(header.toXdr()), latest.id);
  assert.equal(core.ledger.hash, latest.id);
  assert.equal(header.ledgerVersion, protocol);
  assert.equal(header.ledgerSeq, latest.sequence);
  assert(
    latest.sequence > 1 &&
      core.ledger.num === latest.sequence &&
      health.latestLedger === latest.sequence,
  );
  assert.equal(String(header.scpValue.closeTime), latest.closeTime);
  assert.equal(health.latestLedgerCloseTime, latest.closeTime);
  const time = Number(latest.closeTime);
  assert(
    Number.isSafeInteger(time) &&
      now >= time &&
      now - time <= 30 &&
      core.ledger.closeTime === time,
  );
  const ext = header.scpValue.ext;
  if (['stellarValueSignedMs', 'stellarValueEmptyTxSetMs'].includes(ext.type)) {
    const ms =
      ext.type === 'stellarValueSignedMs'
        ? ext.signedMsValue.closeTimeMs
        : ext.proposedMsValue.closeTimeMs;
    assert(
      protocol === 30 &&
        ms / 1000n === BigInt(time) &&
        Number.isSafeInteger(core.ledger.closeTimeMs) &&
        BigInt(core.ledger.closeTimeMs) === ms,
    );
  }
  assert.equal(header.baseFee, 100);
  assert.equal(header.baseReserve, 5000000);
  if (!['stellarValueSignedMs', 'stellarValueEmptyTxSetMs'].includes(ext.type))
    assert(core.ledger.closeTimeMs == null);
  return {
    ledger: latest.sequence,
    time,
    closeTime: latest.closeTime,
    headerXdr: latest.headerXdr,
    id: latest.id,
    version: {
      version: version.version,
      commitHash: version.commitHash,
      captiveCoreVersion: version.captiveCoreVersion,
      protocolVersion: version.protocolVersion,
    },
    core: core.build,
    baseFee: header.baseFee,
    baseReserve: header.baseReserve,
  };
}
export function infrastructure(p) {
  return {
    imageId: p.config,
    revision: p.revision,
    binaries: [...p.binaries],
    user: '65534:65534',
    network: 'none',
    interfaces: ['lo'],
    ports: [],
    mounts: ['/tmp'],
    tmpfsGiB: 2,
    cpus: 2,
    memoryGiB: 4,
    pids: 256,
    capabilities: [],
    environment: ['HOME', 'PATH', 'REVISION'],
    readOnly: true,
    noNewPrivileges: true,
    logDriver: 'none',
    lifetimeSeconds: 540,
  };
}
export function environment(values, p) {
  const required = [
    'HOME=/tmp',
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'REVISION=' + p.revision,
  ];
  if (
    !Array.isArray(values) ||
    values.length !== required.length ||
    !required.every((v) => values.includes(v))
  )
    throw new Failure('invalidConfiguration');
}
export function initialize(shell, run, name, f, protocol) {
  assert(/^SR4-[a-f0-9]{64}$/.test(f.passphrase));
  shell(
    'set +x; umask 077; set -C; mkdir -m 700 /tmp/private; cat > /tmp/private/network; test "$(wc -c < /tmp/private/network)" = 69',
    f.passphrase + '\n',
  );
  run(['exec', '-d', name, 'bash', '/tmp/bootstrap.sh', String(protocol)]);
}
export function runtime(
  name,
  protocol,
  f,
  run = docker,
  trace = tracker(protocol),
  signal,
) {
  const at = trace.at;
  const pin = pins[protocol],
    ref = image(protocol);
  assert(/^sr4-\d+-\d+-(27|30)$/.test(name));
  const exec = (args, input) => {
    if (signal?.aborted) throw new Failure('cancelled');
    const remaining =
      deadline === null ? 12000 : Math.min(12000, deadline - clock());
    if (remaining <= 0) throw new Failure('timeout');
    return run(['exec', '-i', name, ...args], input, remaining);
  };
  const shell = (s, input) => exec(['bash', '-ec', s], input);
  const curl = [
    'curl',
    '-q',
    '--noproxy',
    '*',
    '--proto',
    '=http',
    '-sS',
    '--max-time',
    '5',
    '--max-filesize',
    String(limit),
  ];
  const commitments = [];
  let serial = 0,
    deadline = null;
  const phases = {
    getLedgerEntries: 'source-configuration',
    getNetwork: 'network-identity',
    getVersionInfo: 'version-identity',
    getLatestLedger: 'frozen-latest',
  };
  function rpc(method, params = {}, phase = phases[method]) {
    const url = endpoint(method);
    const id = ++serial;
    trace.begin(method, id, phase);
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    let raw;
    try {
      raw = exec(
        [
          ...curl,
          '--write-out',
          '\\n%{http_code}',
          '-H',
          'Content-Type: application/json',
          '--data-binary',
          '@-',
          url,
        ],
        body,
      );
    } catch (e) {
      if (
        e instanceof Failure &&
        ['timeout', 'cancelled', 'unavailable'].includes(e.message)
      )
        throw e;
      throw new Failure(
        'transport',
        e instanceof Failure ? e.exitCode : undefined,
      );
    }
    const suffix = raw.subarray(-4).toString('latin1');
    if (!/^\n[1-5][0-9]{2}$/.test(suffix)) throw new Failure('transport');
    const status = Number(suffix.slice(1));
    trace.http(status);
    if (status !== 200) throw new Failure('httpFailure');
    const bytes = raw.subarray(0, -4);
    const result = response(bytes, id, method, phase, protocol);
    if (method === 'simulateTransaction') commitments.push(hash(bytes));
    if (
      method !== 'simulateTransaction' ||
      (result && typeof result === 'object' && !('error' in result))
    )
      trace.response();
    return result;
  }
  function checkServices() {
    shell('test "$(ls /sys/class/net)" = lo && test ! -e /var/run/docker.sock');
  }
  function start() {
    at('creation');
    run([
      'run',
      '--pull=never',
      '--detach',
      '--rm',
      '--name',
      name,
      '--network=none',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,nodev,size=2g,mode=1777',
      '--user',
      '65534:65534',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--cpus=2',
      '--memory=4g',
      '--memory-swap=4g',
      '--pids-limit=256',
      '--log-driver=none',
      '--workdir=/tmp',
      '--env',
      'HOME=/tmp',
      '--entrypoint=/bin/sleep',
      ref,
      '540',
    ]);
    trace.done();
    at('image');
    const c = JSON.parse(run(['inspect', name]))[0];
    assert.equal(c.Image, 'sha256:' + pin.config);
    trace.done();
    at('isolation');
    isolation(c, pin);
    trace.done();
    at('environment');
    environment(c.Config.Env, pin);
    assert.deepEqual(c.Config.Entrypoint, ['/bin/sleep']);
    assert.deepEqual(c.Config.Cmd, ['540']);
    trace.done();
    at('isolation');
    checkServices();
    trace.done();
    at('binaries');
    binaries(
      String(
        exec(['sha256sum', '/usr/bin/stellar-core', '/usr/bin/stellar-rpc']),
      ),
      pin,
    );
    shell(
      'umask 077; cat > /tmp/bootstrap.sh',
      readFileSync(new URL('./bootstrap.sh', import.meta.url)),
    );
    trace.done();
    at('credentials');
    initialize(shell, run, name, f, protocol);
    trace.done();
    return infrastructure(pin);
  }
  const info = (port) =>
    parse(exec([...curl, '--fail', 'http://127.0.0.1:' + port + '/info'])).info;
  let pid;
  function processState(action) {
    const cmd = `set -eu
read -r p born < /tmp/validator.pid
[[ $p =~ ^[1-9][0-9]*$ && $born =~ ^[1-9][0-9]*$ ]]
check(){ test "$(readlink /proc/$p/exe)" = /usr/bin/stellar-core && test "$(awk '{print $22}' /proc/$p/stat)" = "$born"; }
check
${action === 'resume' ? 'kill -CONT "$p"' : action === 'stop' ? 'kill -STOP "$p"' : ':'}
for i in {1..40}; do
check
if awk '{sub(/^.*\\) /,"")} ($1 ${action === 'stop' || action === 'check' ? '!=' : '=='} "T"){bad=1} END{exit bad}' /proc/$p/task/*/stat; then echo "$p.$born";exit 0; fi
sleep .025
done
exit 1`;
    let token;
    try {
      token = String(shell(cmd)).trim();
    } catch (e) {
      if (e instanceof Failure && ['timeout', 'cancelled'].includes(e.message))
        throw e;
      throw new Failure(action === 'resume' ? 'resume' : 'suspension');
    }
    assert(/^\d+\.\d+$/.test(token));
    pid ??= token;
    if (pid !== token) throw new Failure('identityMismatch');
    return token;
  }
  function frozen() {
    processState('check');
    const header = String(
      exec([
        'sqlite3',
        '-readonly',
        '-cmd',
        '.timeout 800',
        '/tmp/validator/core.db',
        "SELECT state FROM storestate WHERE statename='lastclosedledgerheader'",
      ]),
    ).trim();
    processState('check');
    return header;
  }
  const observed = new Map();
  function advance(key, n, id) {
    assert(Number.isSafeInteger(n) && n > 0 && n <= 4294967295);
    const old = observed.get(key);
    if (old && n < old.n) throw new Failure('ledgerRegression');
    if (old && n === old.n && id !== old.id)
      throw new Failure('boundaryMismatch');
    observed.set(key, { n, id });
  }
  function ready(after) {
    const phase = after ? 'post-resume-readiness' : 'initial-readiness';
    at('validator', phase);
    const failure = String(
      shell('if test -f /tmp/failure; then cat /tmp/failure; fi'),
    );
    if (failure) {
      at(failure);
      throw new Failure('exit');
    }
    let connecting = 'validator';
    try {
      at('validator', 'pre-suspension-validator');
      const c = info(11626);
      assert(c.network === f.passphrase);
      coreVersion(c.build, pin);
      if (c.ledger.num < after) throw new Failure('ledgerRegression');
      connecting = null;
      assert(
        Number.isSafeInteger(c.ledger.num) &&
          Number.isInteger(c.ledger.version),
      );
      assert.match(c.ledger.hash, /^[a-f0-9]{64}$/);
      assert(Number.isSafeInteger(c.ledger.closeTime));
      advance('validator', c.ledger.num, c.ledger.hash);
      at('upgrade');

      assert(
        [
          'Synced!',
          'Joining SCP',
          'Catching up',
          'Connected',
          'Booting',
        ].includes(c.state),
      );
      if (!after && c.ledger.version === 0 && !observed.has('upgraded'))
        return false;
      assert.equal(c.ledger.version, protocol);
      observed.set('upgraded', true);
      if (c.state !== 'Synced!' || c.ledger.num <= after) return false;
      trace.mark('validatorReady', c.ledger.num);
      trace.done();
      at('rpc', phase);
      connecting = 'health';
      const h = rpc('getHealth', {}, phase);
      connecting = null;
      if (h.latestLedger < after) throw new Failure('ledgerRegression');
      if (h.latestLedger === c.ledger.num)
        assert.equal(h.latestLedgerCloseTime, String(c.ledger.closeTime));

      assert(
        h.status === 'healthy' &&
          Number.isInteger(h.latestLedger) &&
          h.latestLedger > 0 &&
          typeof h.latestLedgerCloseTime === 'string' &&
          /^[1-9]\d{0,10}$/.test(h.latestLedgerCloseTime),
      );
      advance('health', h.latestLedger, h.latestLedgerCloseTime);
      trace.mark('healthy', h.latestLedger);
      trace.done();
      at('history');
      if (
        h.latestLedger <= after ||
        Math.abs(c.ledger.num - h.latestLedger) > 1
      )
        return false;
      at('captive', 'captive-sync');
      connecting = 'captive';
      const captive = info(11826);
      connecting = null;
      if (captive.ledger.num < after) throw new Failure('ledgerRegression');
      assert(Number.isSafeInteger(captive.ledger.closeTime));
      if (c.ledger.num === captive.ledger.num) {
        assert.equal(c.ledger.hash, captive.ledger.hash);
        assert.equal(c.ledger.closeTime, captive.ledger.closeTime);
      }
      if (h.latestLedger === captive.ledger.num)
        assert.equal(h.latestLedgerCloseTime, String(captive.ledger.closeTime));
      assert(captive.network === f.passphrase && captive.build === c.build);
      assert(
        Number.isSafeInteger(captive.ledger.num) &&
          Number.isInteger(captive.ledger.version),
      );
      assert(
        [
          'Synced!',
          'Joining SCP',
          'Catching up',
          'Connected',
          'Booting',
        ].includes(captive.state),
      );
      assert.match(captive.ledger.hash, /^[a-f0-9]{64}$/);
      advance('captive', captive.ledger.num, captive.ledger.hash);
      if (
        captive.ledger.version !== 0 ||
        after ||
        observed.has('captiveUpgraded')
      )
        assert.equal(captive.ledger.version, protocol);
      if (captive.ledger.version === protocol)
        observed.set('captiveUpgraded', true);
      if (captive.state !== 'Synced!' || captive.ledger.num <= after)
        return false;
      assert.equal(captive.ledger.version, protocol);
      trace.done();
      return c;
    } catch (e) {
      if (
        !after &&
        e instanceof Failure &&
        ((connecting &&
          e.message === 'unavailable' &&
          e.exitCode === 7 &&
          !observed.has(connecting)) ||
          (connecting === 'health' &&
            ['startupUnavailable', 'ingestionUnavailable'].includes(
              e.message,
            ) &&
            !observed.has('health')))
      ) {
        trace.transient(e);
        return false;
      }
      throw e;
    }
  }
  async function snapshot(after = 0) {
    const ms = after ? 25000 : 180000;
    deadline = clock() + ms;
    at(
      'synchronization',
      after ? 'post-resume-readiness' : 'initial-readiness',
    );
    if (after) {
      processState('resume');
      trace.mark('resumed');
    }
    const before = await until(
      () => ready(after),
      ms,
      new Failure('readinessExhausted'),
      signal,
      { trace, end: deadline },
    );
    deadline = clock() + 14000;
    trace.poll(1, deadline);
    at('synchronization', 'frozen-validator');
    const token = processState('running');
    processState('stop');
    trace.mark('suspended');
    trace.done();
    checkServices();
    shell(
      'test "$(grep -hcx stellar-core /proc/[0-9]*/comm | grep -cx 1)" = 2; test "$(grep -hcx stellar-rpc /proc/[0-9]*/comm | grep -cx 1)" = 1',
    );
    const result = await coordinate(
      f,
      protocol,
      before,
      token,
      () => {
        at('synchronization', 'frozen-validator');
        return frozen();
      },
      (target, header) => {
        at('captive', 'captive-sync');
        const core = info(11826);
        assert(
          core.network === f.passphrase &&
            core.build === before.build &&
            core.ledger.version === protocol &&
            core.state === 'Synced!',
        );
        advance('captive', core.ledger.num, core.ledger.hash);
        assert(core.ledger.num <= target.ledger);
        if (core.ledger.num === target.ledger) {
          assert.equal(core.ledger.hash, target.id);
          assert.equal(
            String(core.ledger.closeTime),
            String(decode('LedgerHeader', header).scpValue.closeTime),
          );
          trace.mark('captiveSynced', target.ledger);
          trace.done();
        }
        at('rpc', 'frozen-health');
        const health = rpc('getHealth', {}, 'frozen-health');
        assert(
          health.latestLedger <= target.ledger &&
            typeof health.latestLedgerCloseTime === 'string' &&
            health.status === 'healthy' &&
            /^[1-9]\d{0,10}$/.test(health.latestLedgerCloseTime),
        );
        advance('health', health.latestLedger, health.latestLedgerCloseTime);
        trace.mark('healthy', health.latestLedger);
        trace.done();
        at('rpc', 'frozen-latest');
        const latest = rpc('getLatestLedger');
        assert.equal(latest.protocolVersion, protocol);
        const decoded = decode('LedgerHeader', latest.headerXdr);
        assert.equal(hash(decoded.toXdr()), latest.id);
        assert.equal(decoded.ledgerSeq, latest.sequence);
        assert.equal(decoded.ledgerVersion, protocol);
        assert.equal(String(decoded.scpValue.closeTime), latest.closeTime);
        assert(latest.sequence <= target.ledger);
        if (latest.sequence === target.ledger)
          assert.equal(latest.headerXdr, header);
        if (core.ledger.num === latest.sequence)
          assert.equal(core.ledger.hash, latest.id);
        if (health.latestLedger === latest.sequence)
          assert.equal(health.latestLedgerCloseTime, latest.closeTime);
        advance('latest', latest.sequence, latest.id);
        trace.done();
        at('network', 'network-identity');
        const network = rpc('getNetwork');
        assert(
          network.passphrase === f.passphrase &&
            network.protocolVersion === protocol &&
            !network.friendbotUrl,
        );
        trace.done();
        at('network', 'version-identity');
        const version = rpc('getVersionInfo');
        assert(
          version.protocolVersion === protocol &&
            version.commitHash === pin.commit &&
            [pin.rpc, 'v' + pin.rpc].includes(version.version),
        );
        coreVersion(version.captiveCoreVersion, pin);
        trace.done();
        at('synchronization', 'frozen-validator');
        return { core, health, latest, network, version };
      },
      signal,
      14000,
      undefined,
      { trace, end: deadline },
    );
    if (clock() >= deadline) throw new Failure('timeout');
    deadline = null;
    trace.mark('boundaryVerified', result.ledger);
    trace.done();
    trace.finish();
    return result;
  }
  return {
    capture: trace.capture,
    done: trace.done,
    start,
    snapshot,
    rpc,
    commitments,
    at,
    cleanup: () => {
      run(['rm', '-f', name]);
      assert(
        !String(run(['ps', '-aq', '--filter', 'name=^/' + name + '$'])).trim(),
      );
    },
  };
}

export function boundary(protocol, before, token, headerXdr) {
  assert(/^[1-9]\d*\.[1-9]\d*$/.test(token));
  const h = decode('LedgerHeader', headerXdr),
    id = hash(h.toXdr());
  assert.equal(h.ledgerVersion, protocol);
  assert.equal(before.version, protocol);
  assert(
    Number.isInteger(before.num) &&
      before.num > 1 &&
      Number.isSafeInteger(before.closeTime),
  );
  assert.match(before.hash, /^[0-9a-f]{64}$/);
  const movement = h.ledgerSeq - before.num;
  if (movement === 0) {
    assert.equal(id, before.hash);
    assert.equal(String(h.scpValue.closeTime), String(before.closeTime));
  } else {
    assert.equal(movement, 1);
    assert.equal(
      Buffer.from(h.previousLedgerHash.toBytes()).toString('hex'),
      before.hash,
    );
    assert(Number(h.scpValue.closeTime) >= before.closeTime);
  }
  return {
    token,
    before: {
      num: before.num,
      version: before.version,
      hash: before.hash,
      closeTime: before.closeTime,
    },
    movement,
    id,
    ledger: h.ledgerSeq,
  };
}
export async function coordinate(
  f,
  protocol,
  before,
  token,
  frozen,
  read,
  signal,
  ms = 14000,
  clock = () => Math.floor(Date.now() / 1000),
  polling = {},
) {
  assert(before.network === f.passphrase && before.state === 'Synced!');
  const header = frozen(),
    validator = boundary(protocol, before.ledger, token, header);
  polling.trace?.mark('frozenRead', validator.ledger);
  const current = await until(
    () => {
      const v = read(validator, header),
        { core, health, latest, network, version } = v;
      assert(
        core.network === f.passphrase &&
          network.passphrase === f.passphrase &&
          core.build === before.build,
      );
      assert.equal(core.state, 'Synced!');
      assert.equal(health.status, 'healthy');
      assert(
        [pins[protocol].rpc, 'v' + pins[protocol].rpc].includes(
          version.version,
        ) && version.commitHash === pins[protocol].commit,
      );
      const observed = decode('LedgerHeader', latest.headerXdr);
      assert.equal(hash(observed.toXdr()), latest.id);
      assert.equal(observed.ledgerSeq, latest.sequence);
      assert.equal(observed.ledgerVersion, protocol);
      assert.equal(String(observed.scpValue.closeTime), latest.closeTime);
      assert(/^[1-9]\d{0,10}$/.test(health.latestLedgerCloseTime));
      if (core.ledger.num === latest.sequence) {
        assert.equal(core.ledger.hash, latest.id);
        assert.equal(String(core.ledger.closeTime), latest.closeTime);
      }
      if (health.latestLedger === latest.sequence)
        assert.equal(health.latestLedgerCloseTime, latest.closeTime);
      assert.match(core.ledger.hash, /^[0-9a-f]{64}$/);
      assert(
        Number.isSafeInteger(core.ledger.closeTime) &&
          typeof health.latestLedgerCloseTime === 'string' &&
          typeof latest.closeTime === 'string',
      );
      for (const n of [
        network.protocolVersion,
        version.protocolVersion,
        core.ledger.version,
        latest.protocolVersion,
      ])
        assert.equal(n, protocol);
      const positions = [core.ledger.num, health.latestLedger, latest.sequence];
      assert(
        positions.every(
          (n) => Number.isSafeInteger(n) && n > 0 && n <= validator.ledger,
        ),
      );
      if (core.ledger.num === validator.ledger)
        assert.equal(core.ledger.hash, validator.id);
      if (latest.sequence === validator.ledger)
        assert.equal(latest.headerXdr, header);
      if (core.ledger.num === validator.ledger)
        assert.equal(
          String(core.ledger.closeTime),
          String(decode('LedgerHeader', header).scpValue.closeTime),
        );
      if (health.latestLedger === validator.ledger)
        assert.equal(
          health.latestLedgerCloseTime,
          String(decode('LedgerHeader', header).scpValue.closeTime),
        );

      if (positions.some((n) => n < validator.ledger)) return false;
      return v;
    },
    ms,
    new Failure('timeout'),
    signal,
    polling,
  );
  assert.equal(frozen(), header);
  const checkedAt = clock(),
    base = identity(f, protocol, current, checkedAt);
  return {
    ...base,
    checkedAt,
    validator,
    health: current.health.status,
    protocol,
    networkFingerprint: hash(f.network),
    closeTimeMs: current.core.ledger.closeTimeMs ?? null,
  };
}
export function checkSnapshot(f, protocol, s) {
  const { checkedAt, validator, closeTimeMs } = s;
  assert(Number.isSafeInteger(checkedAt));
  const { time, ledger, id, headerXdr, version, core, health, closeTime } = s;
  const latest = {
    sequence: ledger,
    id,
    headerXdr,
    closeTime,
    protocolVersion: protocol,
  };
  const base = identity(
    f,
    protocol,
    {
      network: { passphrase: f.passphrase, protocolVersion: protocol },
      version,
      health: {
        status: health,
        latestLedger: ledger,
        latestLedgerCloseTime: closeTime,
      },
      latest,
      core: {
        network: f.passphrase,
        build: core,
        state: 'Synced!',
        ledger: {
          num: ledger,
          version: protocol,
          hash: id,
          closeTime: time,
          closeTimeMs,
        },
      },
    },
    checkedAt,
  );
  return {
    ...base,
    checkedAt,
    validator: boundary(protocol, validator.before, validator.token, headerXdr),
    health,
    protocol,
    networkFingerprint: hash(f.network),
    closeTimeMs,
  };
}
