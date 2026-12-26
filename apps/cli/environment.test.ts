import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, renameSync, rmSync } from 'node:fs';
import {
  mkdtemp,
  writeFile,
  readFile,
  rm,
  mkdir,
  link,
  rename,
  symlink,
  readdir,
  realpath,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { it, expect, vi, beforeEach, afterEach, describe } from 'vitest';
import { accountInspector } from '@stellar-revive/stellar-adapter';
import type { AccountInspector } from '@stellar-revive/core';
import { runCli } from './src/cli.js';
import { renderCi } from './src/ci.js';
import type { CiReport } from '@stellar-revive/core';
import {
  checkpointWriter,
  readCheckpointFile,
} from './src/checkpoint-files.js';

const home = process.cwd(),
  dir = '.revive-checkpoints',
  out = dir + '/before.json';
const address = 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H';
const capture = [
  'checkpoint',
  'b.yaml',
  '--bindings',
  'mapping.json',
  '--out',
  out,
  '--json',
];
const offline = ['--checkpoint', out, '--current', out, '--json'];
const reader: AccountInspector = {
  ...accountInspector,
  lookup: async () =>
    new Map([
      [address, { state: 'present', ledger: 123, balanceStroops: '123' }],
    ]),
};
async function run(args: string[], inspector: AccountInspector = reader) {
  let stdout = '',
    stderr = '';
  const code = await runCli(
    args,
    {
      out: (s) => {
        stdout += s;
      },
      err: (s) => {
        stderr += s;
      },
    },
    undefined,
    inspector,
  );
  return { code, stdout, stderr };
}
// Retain the creation identity independently of the spelling used by the CLI.
function directoryId(path: string) {
  const s = lstatSync(path, { bigint: true });
  if (!s.isDirectory() || s.isSymbolicLink() || s.dev <= 0n || s.ino <= 0n)
    throw Error('Invalid fixture directory');
  return { dev: s.dev, ino: s.ino };
}
function workspace(original: string) {
  const created = directoryId(original);
  const root = realpathSync.native(original);
  function verify(path: string) {
    const current = directoryId(path);
    if (created.dev !== current.dev || created.ino !== current.ino)
      throw Error('Fixture identity changed');
  }
  verify(root);
  verify(original);
  return {
    root,
    original,
    created,
    verify,
    enter(path: string) {
      try {
        verify(path);
        process.chdir(path);
        verify('.');
      } catch {
        throw Error('Fixture entry refused');
      }
    },
    dispose() {
      verify(root);
      // Recheck after detaching the name, before recursive removal.
      const detached = join(dirname(root), 'revive-clean-' + randomUUID());
      renameSync(root, detached);
      verify(detached);
      rmSync(detached, { recursive: true });
    },
  };
}
type Fixture = ReturnType<typeof workspace>;

function classify(path: string, fixture: Fixture) {
  const actual = realpathSync.native(path);
  const target = directoryId(actual);
  const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const components = path.split(sep),
    canonical = actual.split(sep);
  let ancestorRedirectDetected = false;
  for (let p = dirname(path); p !== dirname(p); p = dirname(p))
    if (lstatSync(p).isSymbolicLink()) ancestorRedirectDetected = true;
  const localDriveSyntax = /^[A-Za-z]:\\[^:]*$/.test(path);
  const exactCanonicalMatch = path === actual;
  const asciiFoldedMatch = fold(path) === fold(actual);
  const sameDevice = target.dev === fixture.created.dev;
  const sameInode = target.ino === fixture.created.ino;
  return {
    platform: process.platform,
    localDriveSyntax,
    exactCanonicalMatch,
    asciiFoldedMatch,
    shortNameIndicator: components.some((c) => /~\d/.test(c)),
    componentCountChanged: components.length !== canonical.length,
    componentLengthsChanged: components.some(
      (c, i) => c.length !== canonical[i]?.length,
    ),
    sameDevice,
    sameInode,
    positiveIdentity: target.dev > 0n && target.ino > 0n,
    ancestorRedirectDetected,
    supported:
      sameDevice &&
      sameInode &&
      (process.platform === 'win32'
        ? localDriveSyntax && asciiFoldedMatch && !ancestorRedirectDetected
        : exactCanonicalMatch),
  };
}

describe('environment CLI', () => {
  let root: string;
  let fixture: Fixture | undefined;
  beforeEach(async () => {
    try {
      fixture = workspace(await mkdtemp(join(tmpdir(), 'revive-env-')));
      root = fixture.root;
      fixture.enter(root);
      execFileSync('git', ['init', '-q'], { stdio: 'pipe' });
      await writeFile('.gitignore', dir + '/\n');
      await writeFile(
        'b.yaml',
        'version: 1\nnetwork: testnet\nproject: example\naccounts: [{name: user}]',
      );
      await writeFile(
        'mapping.json',
        JSON.stringify({
          version: 1,
          network: 'testnet',
          project: 'example',
          accounts: { user: address },
        }),
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(() => {
          throw Error('unexpected network');
        }),
      );
    } catch {
      throw Error('Environment fixture setup failed');
    }
  });
  afterEach(() => {
    const active = fixture;
    fixture = undefined;
    try {
      process.chdir(home);
      active?.dispose();
    } catch {
      throw Error('Environment fixture restoration or cleanup failed');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  describe('SR009 CLI', () => {
    const args = [
      'recover-verify',
      '--checkpoint',
      out,
      '--disrupted',
      out,
      '--current',
      out,
    ];
    it('accepts canonical files and renders stable bounded reports safely', async () => {
      expect((await run(capture)).code).toBe(0);
      const { renderRecovery } = await import('./src/recover-verify.js');
      for (const format of ['json', 'text', 'markdown']) {
        const command = [...args, '--format', format];
        const r = await run(command);
        expect(r.code).toBe(0);
        expect(await run(command)).toEqual(r);
        expect(r.stdout).not.toContain(address);
        if (format === 'json') {
          const doc = JSON.parse(r.stdout);
          expect(doc).toMatchObject({
            version: 'sr009-recovery-report-1',
            status: 'satisfied',
            simulation: 'none',
            externalWrites: 0,
          });
          doc.session.project = '<tag>\n::error::@user|[x](url)\r';
          doc.resources[0].id = doc.session.project;
          expect(renderRecovery(doc, 'markdown')).not.toMatch(
            /<tag>|::|@user|\[x\]|\r/,
          );
          doc.session.project = 'x'.repeat(1024 * 1024);
          expect(() => renderRecovery(doc, 'json')).toThrow();
        }
      }
    });
    it('rejects duplicate options, execution switches and injected session files', async () => {
      expect((await run(capture)).code).toBe(0);
      for (const flag of [
        '--disrupted=' + out,
        '--format=html',
        '--session=private',
        '--execute',
        '--help',
        '--version',
        'private',
      ]) {
        const result = await run([...args, flag]);
        expect(result).toMatchObject({ code: 1, stdout: '' });
        expect(result.stderr).not.toContain('private');
      }
    });
    it('rejects rehashed summaries and unsafe file targets at every position', async () => {
      const doc = JSON.parse((await run(capture)).stdout);
      delete doc.digest;
      doc.resources[0].state = 'absent';
      doc.digest = createHash('sha256')
        .update(JSON.stringify(doc))
        .digest('hex');
      const bad = dir + '/bad.json';
      await writeFile(bad, JSON.stringify(doc));
      for (const i of [2, 4, 6]) {
        for (const path of [bad, '../private.json']) {
          const command = args.slice();
          command[i] = path;
          expect(await run(command)).toMatchObject({ code: 1, stdout: '' });
        }
      }
    });
    it('retains attention for incomplete evidence', async () => {
      expect(
        (await run(capture, { ...reader, lookup: async () => new Map() })).code,
      ).toBe(2);
      expect((await run(args)).code).toBe(2);
    });
    it('runs compiled verification with network, journal reads and writes denied', async () => {
      expect((await run(capture)).code).toBe(0);
      const guard = `import net from 'node:net';import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
 const denied=()=>process.exit(91);globalThis.fetch=denied;net.Socket.prototype.connect=denied;
 for(const api of [fs,fs.promises]){
 for(const key of ['writeFile','writeFileSync','appendFile','mkdir','unlink','rename','link'])if(api[key])api[key]=denied;
 for(const key of ['open','readFile','readFileSync','openSync','readdir','stat','lstat']){
 const original=api[key];if(original)api[key]=function(path,...rest){
 if(String(path).includes('.stellar-transactions')||String(path).replaceAll(String.fromCharCode(92),'/').includes('.revive/'))denied()
 return original.call(this,path,...rest)
 }
 }}
 syncBuiltinESMExports()`;
      const before = await readFile(out);
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'data:text/javascript,' + encodeURIComponent(guard),
          join(home, 'apps/cli/dist/index.js'),
          ...args,
          '--format=json',
        ],
        { encoding: 'utf8', timeout: 15000 },
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        externalWrites: 0,
        advisoryOnly: true,
        submissionHistory: 'unchecked',
      });
      expect(await readFile(out)).toEqual(before);
      expect(await readdir(dir)).toEqual(['before.json']);
    }, 20000);
  });
  describe('SR008 CLI', () => {
    const check = ['ci-check', ...offline.slice(0, -1)];
    it('rejects invalid representations without disclosing arguments or emitting reports', async () => {
      expect((await run(['ci-check', '--help'])).stdout).toContain('--policy');
      expect((await run(capture)).code).toBe(0);
      for (const args of [
        ['ci-check'],
        ['ci-check', '--current', out],
        ['ci-check', '--checkpoint', out],
        ...[
          ['--policy', 'private'],
          ['--format=private'],
          ['--checkpoint=' + out],
          ['--current', out],
          ['--format', 'markdown', '--format=json'],
          ['--policy', 'strict', '--policy=advisory'],
          ['--policy='],
          ['--private', '--help'],
          ['--version'],
          ['--json'],
          ['private'],
          ['--'],
        ].map((tail) => [...check, ...tail]),
      ]) {
        const r = await run(args);
        expect(r).toMatchObject({ code: 1, stdout: '' });
        expect(r.stderr).not.toMatch(/private|revive-checkpoints/);
      }
    });
    it('renders stable bounded formats offline without contacting the adapter or changing files', async () => {
      const initial = await run(capture);
      expect(initial.code).toBe(0);
      const deny = vi.fn(async () => {
        throw Error('network');
      });
      const spies = (['lookup', 'trustlines', 'contract'] as const).map((k) =>
        vi.spyOn(accountInspector, k).mockImplementation(deny),
      );
      try {
        for (const format of ['text', 'json', 'markdown']) {
          const args = [...check, '--format', format];
          const r = await run(args, { ...reader, lookup: deny });
          expect(r).toMatchObject({ code: 0, stderr: '' });
          expect(await run(args)).toEqual(r);
          expect(r.stdout).not.toContain(address);
          expect(r.stdout).toContain('healthy');
          if (format === 'text') expect(await run(check)).toEqual(r);
          if (format === 'json')
            expect(JSON.parse(r.stdout)).toMatchObject({
              version: 'sr008-ci-report-1',
              exitCode: 0,
              policy: 'strict',
              counts: { total: 1, attention: 0 },
            });
        }
        expect(deny).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(await readdir(dir)).toEqual(['before.json']);
        expect(await readFile(out, 'utf8')).toBe(initial.stdout);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }, 15000);
    it('escapes hostile display strings and bounds output before printing', async () => {
      expect((await run(capture)).code).toBe(0);
      const report: CiReport = JSON.parse(
        (await run([...check, '--format=json'])).stdout,
      );
      const hostile =
        'x|y\r\n::warning:: #123 @team <a> [link](https://bad) \u001b\u202e';
      const row = report.resources[0]!;
      const output = renderCi(
        {
          ...report,
          project: hostile,
          resources: [{ ...row, reason: hostile, blockedBy: [hostile] }],
        },
        'markdown',
      );
      expect(output).not.toMatch(/\r|::|@|#123|<|\[|https:\/\/|\u202e/);
      expect(output).not.toContain('\u001b');
      expect(
        output
          .split('\n')
          .find((l) => l.startsWith('account:'))
          ?.split('|'),
      ).toHaveLength(7);
      expect(output).toContain('U+7C');
      expect(() =>
        renderCi({ ...report, project: 'x'.repeat(1024 * 1024) }, 'json'),
      ).toThrow('too large');
    });
    it('returns attention for missing evidence with distinct policy exits', async () => {
      expect(
        (await run(capture, { ...reader, lookup: async () => new Map() })).code,
      ).toBe(2);
      for (const policy of ['strict', 'advisory']) {
        const r = await run([...check, '--format=json', '--policy', policy]);
        expect(r.code).toBe(policy === 'strict' ? 2 : 0);
        expect(JSON.parse(r.stdout)).toMatchObject({
          status: 'attention-required',
          current: { complete: false },
          exitCode: r.code,
        });
      }
    });
    it('rejects bad digests and rehashed contradictions on either side, including advisory', async () => {
      const saved = await run(capture);
      expect(saved.code).toBe(0);
      const doc = JSON.parse(saved.stdout);
      const invalid = dir + '/invalid.json';
      const wrong = JSON.stringify({ ...doc, digest: '0'.repeat(64) });
      delete doc.digest;
      doc.resources[0].state = 'absent';
      doc.digest = createHash('sha256')
        .update(JSON.stringify(doc))
        .digest('hex');
      for (const bytes of [
        wrong,
        JSON.stringify(doc),
        '{ "secret":',
        Buffer.alloc(1024 * 1024 + 1),
      ]) {
        await writeFile(invalid, bytes);
        for (const [a, b] of [
          [invalid, out],
          [out, invalid],
        ] as const) {
          const result = await run([
            'ci-check',
            '--checkpoint',
            a,
            '--current',
            b,
            '--policy=advisory',
            '--format=json',
          ]);
          expect(result).toMatchObject({ code: 1, stdout: '' });
          expect(result.stderr).not.toMatch(/secret|invalid.json/);
        }
      }
    }, 15000);
    it('refuses traversal, hard links and unignored input files', async () => {
      expect((await run(capture)).code).toBe(0);
      for (const path of ['../before.json', 'b.yaml']) {
        expect(
          (await run(['ci-check', '--checkpoint', path, '--current', out]))
            .code,
        ).toBe(1);
      }
      await link(out, 'copy');
      expect((await run(check)).code).toBe(1);
      await rm('copy');
      await writeFile('.gitignore', '');
      expect((await run(check)).code).toBe(1);
    });
    it('uses the compiled offline path with network and submission transports denied', async () => {
      expect((await run(capture)).code).toBe(0);
      // A network attempt must fail the child even if application code catches it.
      const guard =
        "import net from 'node:net'; const denied=()=>process.exit(91); globalThis.fetch=denied; net.Socket.prototype.connect=denied;";
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'data:text/javascript,' + encodeURIComponent(guard),
          join(home, 'apps/cli/dist/index.js'),
          ...check,
          '--format=json',
        ],
        { encoding: 'utf8', timeout: 15000 },
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        executable: false,
        submissionHistory: 'unchecked',
      });
      expect(await readdir(dir)).toEqual(['before.json']);
    }, 20000);
    it('propagates compiled policy exits and cleans disposable fixtures on validation failure', async () => {
      const temporary = await mkdtemp(join(root, 'demo-'));
      for (const [name, policy, status] of [
        ['missing-holder', 'strict', 2],
        ['missing-holder', 'advisory', 0],
        ['invalid', 'advisory', 1],
      ] as const) {
        const result = spawnSync(
          process.execPath,
          [
            join(home, 'examples/ci/demo.mjs'),
            '--report',
            name,
            policy,
            'json',
          ],
          {
            env: {
              ...process.env,
              TMP: temporary,
              TEMP: temporary,
              TMPDIR: temporary,
            },
            encoding: 'utf8',
            timeout: 25000,
          },
        );
        expect(result.status).toBe(status);
        if (status === 1) expect(result.stdout).toBe('');
        else
          expect(JSON.parse(result.stdout)).toMatchObject({
            status: 'attention-required',
            exitCode: status,
            executable: false,
          });
        expect(
          (await readdir(temporary)).filter((n) => n.startsWith('revive-ci-')),
        ).toEqual([]);
      }
    }, 90000);
  });
  it('R3 qualifies the original workspace separately from canonical entry', async () => {
    const active = fixture!;
    try {
      const original = classify(active.original, active);
      const canonicalWorkspaceAccepted = await checkpointWriter(out).then(
        (writer) => typeof writer === 'function',
        () => false,
      );
      active.enter(active.original);
      const entered = classify(resolve('.'), active);
      process.stdout.write(
        'SR007 workspace ' +
          JSON.stringify({
            ...original,
            enteredSupported: entered.supported,
            canonicalWorkspaceAccepted,
          }) +
          '\n',
      );
      expect(canonicalWorkspaceAccepted).toBe(true);
      if (entered.supported)
        await expect(checkpointWriter(out)).resolves.toBeTypeOf('function');
      else
        await expect(checkpointWriter(out)).rejects.toThrow(
          'Unsafe checkpoint',
        );
    } catch {
      throw Error('Original workspace qualification failed');
    } finally {
      active.enter(root);
    }
  });
  it.runIf(process.platform === 'win32')(
    'R3 rejects a genuine short workspace alias when available',
    async () => {
      const active = fixture!;
      try {
        // Expand only the current directory. No path is interpolated into shell input.
        const short = execFileSync(
          'cmd.exe',
          ['/d', '/u', '/c', 'for %I in (.) do @echo %~sI'],
          { stdio: ['ignore', 'pipe', 'pipe'] },
        )
          .toString('utf16le')
          .trim();
        const evidence = classify(short, active);
        if (evidence.asciiFoldedMatch) {
          process.stdout.write('SR007 short alias unavailable\n');
          return;
        }
        expect(evidence.shortNameIndicator).toBe(true);
        active.enter(short);
        expect(classify(resolve('.'), active).supported).toBe(false);
        await expect(checkpointWriter(out)).rejects.toThrow(
          'Unsafe checkpoint',
        );
      } catch {
        throw Error('Short workspace qualification failed');
      } finally {
        active.enter(root);
      }
    },
  );
  it('R3 restores cwd and refuses entry or cleanup of a replacement', async () => {
    const child = workspace(await mkdtemp(join(root, 'child-')));
    try {
      child.enter(child.root);
      child.verify('.');
    } finally {
      fixture!.enter(root);
    }
    expect(process.cwd() === root).toBe(true);
    const moved = join(root, 'saved');
    await rename(child.root, moved);
    await mkdir(child.root);
    await writeFile(join(child.root, 'marker'), 'replacement');
    expect(() => child.enter(child.root)).toThrow('Fixture entry refused');
    expect(() => child.dispose()).toThrow('Fixture identity changed');
    expect(await readFile(join(child.root, 'marker'), 'utf8')).toBe(
      'replacement',
    );
    child.verify(moved);
  });
  it.runIf(process.platform === 'win32')(
    'R2 native Windows capture and offline review survive case-only path changes',
    async () => {
      const canonical = await realpath(root);
      const workspace = join(canonical, 'Parent', 'Workspace');
      await mkdir(workspace, { recursive: true });
      const inputs = ['b.yaml', 'mapping.json'];
      for (const name of inputs)
        await writeFile(join(workspace, name), await readFile(name));
      for (const [index, path] of [
        workspace,
        join(canonical, 'PARENT', 'Workspace'),
        join(canonical, 'Parent', 'workspace'),
      ].entries()) {
        process.chdir(path);
        expect(await realpath('.')).toBe(workspace);
        const file = dir + '/case' + index + '.json';
        const result = await run([...capture.slice(0, 5), file, '--json']);
        expect(result.code).toBe(0);
        expect(await readCheckpointFile(file)).toBe(result.stdout);
        const lookup = vi.fn(reader.lookup);
        for (const command of ['diff', 'recover-plan']) {
          const checked = await run(
            [
              command,
              '--checkpoint',
              dir + '/case0.json',
              '--current',
              file,
              '--json',
            ],
            { ...reader, lookup },
          );
          expect(checked.code).toBe(0);
          expect(JSON.parse(checked.stdout).reset).toBe('not-inferred');
        }
        expect(lookup).not.toHaveBeenCalled();
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(await readdir(dir)).toHaveLength(3);
    },
    30000,
  );
  it('rejects a rehashed summary in either offline file before emitting advice', async () => {
    const original = await run(capture);
    expect(original.code).toBe(0);
    const doc = JSON.parse(original.stdout);
    doc.resources[0].state = 'absent';
    delete doc.digest;
    doc.digest = createHash('sha256').update(JSON.stringify(doc)).digest('hex');
    const path = dir + '/forged.json';
    const altered = JSON.stringify(doc);
    await writeFile(path, altered);
    const lookup = vi.fn(reader.lookup);
    for (const mode of ['diff', 'recover-plan']) {
      for (const [a, b] of [
        [path, out],
        [out, path],
      ] as const) {
        const result = await run(
          [mode, '--checkpoint', a, '--current', b, '--json'],
          { ...reader, lookup },
        );
        expect(result.code).toBe(1);
        expect(result.stdout).toBe('');
        expect(result.stderr).not.toContain(address);
      }
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await readFile(path, 'utf8')).toBe(altered);
    expect(await readFile(out, 'utf8')).toBe(original.stdout);
    expect((await readdir(dir)).sort()).toEqual(['before.json', 'forged.json']);
  }, 15000);
  it('shows the three read-only commands and version', async () => {
    const help = await run(['--help']);
    for (const name of ['checkpoint', 'diff', 'recover-plan']) {
      expect(help.stdout).toContain(name);
      expect((await run([name, '--help'])).stdout).toContain('--json');
    }
    expect((await run(['--version'])).stdout).toMatch(/^\d+\./);
  });
  it.each([
    ['checkpoint'],
    ['diff', '--checkpoint', out],
    ['recover-plan', '--current', out],
    ['diff', ...offline, '--bindings', 'sensitive'],
    ['recover-plan', 'b.yaml', ...offline],
    ['diff', ...offline, '--json'],
    [...capture, '--out=sensitive'],
    ['checkpoint', '--sensitive'],
  ])(
    'rejects invalid or conflicting arguments without echoing input %j',
    async (...args) => {
      const r = await run(args);
      expect(r.code).toBe(1);
      expect(r.stderr).not.toContain('sensitive');
      expect(r.stdout).toBe('');
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it('publishes once and compares offline deterministically without writes or network', async () => {
    const first = await run(capture);
    expect(first.code, first.stderr).toBe(0);
    expect(await readFile(out, 'utf8')).toBe(first.stdout);
    expect((await run(capture)).code).toBe(1);
    const lookup = vi.fn(reader.lookup);
    for (const mode of ['diff', 'recover-plan']) {
      const report = await run([mode, ...offline], { ...reader, lookup });
      expect(report.code).toBe(0);
      expect(await run([mode, ...offline])).toEqual(report);
      expect(JSON.parse(report.stdout).reset).toBe('not-inferred');
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual(['before.json']);
    expect(await readFile(out, 'utf8')).toBe(first.stdout);
  }, 15000);
  it('returns attention on incomplete capture and review of a missing account', async () => {
    const r = await run(capture, { ...reader, lookup: async () => new Map() });
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).complete).toBe(false);
    const live = await run(
      [
        'recover-plan',
        'b.yaml',
        '--bindings',
        'mapping.json',
        '--checkpoint',
        out,
      ],
      {
        ...reader,
        lookup: async () =>
          new Map([[address, { state: 'absent', ledger: 124 }]]),
      },
    );
    expect(live.code).toBe(2);
    expect(live.stdout).toContain('manual-review');
    expect(live.stdout).not.toContain('review-account');
    expect(await readdir(dir)).toEqual(['before.json']);
  });
  it('rejects ignored-path exceptions and traversal before inspection', async () => {
    const lookup = vi.fn(reader.lookup);
    await writeFile('.gitignore', '');
    for (const path of [
      out,
      '../bad.json',
      dir + '/../bad.json',
      dir + '/aux.json',
      'other.json',
    ]) {
      expect(
        (await run([...capture.slice(0, 5), path], { ...reader, lookup })).code,
      ).toBe(1);
    }
    expect(lookup).not.toHaveBeenCalled();
  });
  it('rejects directory substitution between validation and publication', async () => {
    const save = await checkpointWriter(out);
    await rename(dir, 'moved');
    await mkdir(dir, { mode: 0o700 });
    await expect(save('test')).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
    expect(await readdir('moved')).toEqual([]);
  });
  it('rejects linked directories, hardlinks, oversized input and invalid UTF-8', async () => {
    await mkdir('external', { mode: 0o700 });
    await symlink(join(root, 'external'), dir, 'junction');
    await expect(checkpointWriter(out)).rejects.toThrow();
    await rm(dir);
    await mkdir(dir, { mode: 0o700 });
    await link('b.yaml', out);
    await expect(readCheckpointFile(out)).rejects.toThrow();
    await rm(out);
    await writeFile(out, Buffer.from([255]));
    await expect(readCheckpointFile(out)).rejects.toThrow();
    await writeFile(out, Buffer.alloc(1024 * 1024 + 1));
    await expect(readCheckpointFile(out)).rejects.toThrow();
  });
  it('does not replace a racing destination or leave partial output', async () => {
    const publish = await checkpointWriter(out);
    await writeFile(out, 'existing');
    await expect(publish('replacement')).rejects.toThrow();
    expect(await readFile(out, 'utf8')).toBe('existing');
    expect(await readdir(dir)).toEqual(['before.json']);
  });
});
