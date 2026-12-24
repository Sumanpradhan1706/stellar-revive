import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { Failure, tracker } from './diagnostics.mjs';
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
export function docker(args, input) {
  client ??= mkdtempSync('/tmp/sr4-docker-');
  const r = spawnSync('docker', args, {
    env: { PATH: '/usr/bin:/bin', HOME: client, DOCKER_CONFIG: client },
    input,
    timeout: 12000,
    maxBuffer: limit,
    killSignal: 'SIGKILL',
  });
  if (r.error || r.status !== 0)
    throw new Failure(
      r.error?.code === 'ETIMEDOUT'
        ? 'timeout'
        : r.status === 7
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
export function response(bytes, id) {
  const msg = parse(bytes);
  assert.equal(msg.jsonrpc, '2.0');
  assert.equal(msg.id, id);
  if ('error' in msg) {
    assert.deepEqual(Object.keys(msg).sort(), ['error', 'id', 'jsonrpc']);
    assert(
      Number.isInteger(msg.error.code) && typeof msg.error.message === 'string',
    );
    if (msg.error.code === -32602) throw new Failure('rpcValidation');
    if (
      msg.error.code === -32603 &&
      /^data stores are not initialized(?:$|: )/.test(msg.error.message)
    )
      throw new Failure('unavailable');
    throw new Failure('simulatorFailure');
  }
  assert.deepEqual(Object.keys(msg).sort(), ['id', 'jsonrpc', 'result']);
  return msg.result;
}
export async function until(tryOnce, ms, reason, signal) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Failure('cancelled');
    const result = tryOnce();
    if (Date.now() >= deadline) break;
    if (result) return result;
    await delay(350, undefined, { signal }).catch(() => {
      throw new Failure('cancelled');
    });
  }
  throw reason instanceof Error ? reason : Error(reason);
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
  for (const v of [core.build, version.captiveCoreVersion])
    assert(
      /^v?\d+\.\d+\.\d+(?:[-+ ][a-zA-Z0-9.+-]{1,65})?$/.test(v) &&
        v.replace(/^v/, '').split(/[-+ ]/)[0] === pin.core,
    );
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
    return run(['exec', '-i', name, ...args], input);
  };
  const shell = (s, input) => exec(['bash', '-ec', s], input);
  const curl = [
    'curl',
    '-q',
    '--noproxy',
    '*',
    '--proto',
    '=http',
    '-fsS',
    '--max-time',
    '5',
    '--max-filesize',
    String(limit),
  ];
  const commitments = [];
  let serial = 0;
  function rpc(method, params = {}) {
    const id = ++serial,
      body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const bytes = exec(
      [
        ...curl,
        '-H',
        'Content-Type: application/json',
        '--data-binary',
        '@-',
        endpoint(method),
      ],
      body,
    );
    let result;
    try {
      result = response(bytes, id);
    } catch (e) {
      throw e instanceof Failure ? e : new Failure('malformed');
    }
    if (method === 'simulateTransaction') commitments.push(hash(bytes));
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
    at('image');
    const c = JSON.parse(run(['inspect', name]))[0];
    assert.equal(c.Image, 'sha256:' + pin.config);
    at('isolation');
    isolation(c, pin);
    at('environment');
    environment(c.Config.Env, pin);
    assert.deepEqual(c.Config.Entrypoint, ['/bin/sleep']);
    assert.deepEqual(c.Config.Cmd, ['540']);
    at('isolation');
    checkServices();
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
    at('credentials');
    initialize(shell, run, name, f, protocol);
    return infrastructure(pin);
  }
  const info = (port) =>
    parse(exec([...curl, 'http://127.0.0.1:' + port + '/info'])).info;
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
    } catch {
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
  function ready(after) {
    const failure = String(
      shell('if test -f /tmp/failure; then cat /tmp/failure; fi'),
    );
    if (failure) {
      at(failure);
      throw new Failure('exit');
    }
    try {
      at('validator');
      const c = info(11626);
      assert(c.network === f.passphrase);
      assert(
        Number.isSafeInteger(c.ledger.num) &&
          Number.isInteger(c.ledger.version),
      );
      at('upgrade');
      if (!after && c.ledger.version === 0) return false;
      assert.equal(c.ledger.version, protocol);
      assert(
        [
          'Synced!',
          'Joining SCP',
          'Catching up',
          'Connected',
          'Booting',
        ].includes(c.state),
      );
      if (c.state !== 'Synced!' || c.ledger.num <= after) return false;
      at('rpc');
      const h = rpc('getHealth');
      at('history');
      assert(
        h.status === 'healthy' &&
          Number.isInteger(h.latestLedger) &&
          h.latestLedger > 0 &&
          /^[1-9]\d{0,10}$/.test(h.latestLedgerCloseTime),
      );
      if (
        h.latestLedger <= after ||
        Math.abs(c.ledger.num - h.latestLedger) > 1
      )
        return false;
      at('captive');
      const captive = info(11826);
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
      if (captive.ledger.version !== 0 || after)
        assert.equal(captive.ledger.version, protocol);
      if (captive.state !== 'Synced!' || captive.ledger.num <= after)
        return false;
      assert.equal(captive.ledger.version, protocol);
      return c;
    } catch (e) {
      if (!after && e instanceof Failure && e.message === 'unavailable')
        return false;
      throw e;
    }
  }
  async function snapshot(after = 0) {
    at('synchronization');
    if (after) processState('resume');
    const before = await until(
      () => ready(after),
      after ? 25000 : 180000,
      new Failure('timeout'),
      signal,
    );
    at('synchronization');
    const token = processState('running');
    processState('stop');
    checkServices();
    shell(
      'test "$(grep -hcx stellar-core /proc/[0-9]*/comm | grep -cx 1)" = 2; test "$(grep -hcx stellar-rpc /proc/[0-9]*/comm | grep -cx 1)" = 1',
    );
    return coordinate(
      f,
      protocol,
      before,
      token,
      frozen,
      () => {
        at('captive');
        const core = info(11826);
        at('rpc');
        const health = rpc('getHealth'),
          latest = rpc('getLatestLedger');
        at('network');
        const network = rpc('getNetwork'),
          version = rpc('getVersionInfo');
        at('synchronization');
        return { core, health, latest, network, version };
      },
      signal,
    );
  }
  return {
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
) {
  assert(before.network === f.passphrase && before.state === 'Synced!');
  const header = frozen(),
    validator = boundary(protocol, before.ledger, token, header);
  const current = await until(
    () => {
      const v = read(),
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
