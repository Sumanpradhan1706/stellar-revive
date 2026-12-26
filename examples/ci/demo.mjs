// The CLI receives ordinary checkpoint paths, never a fixture or transport switch.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import assert from 'node:assert/strict';
import { fixture, scenarios } from '../recovery/fixtures.mjs';

const cli = fileURLToPath(
  new URL('../../apps/cli/dist/index.js', import.meta.url),
);
const cases = [...scenarios, 'missing-line', 'unchanged-unhealthy', 'invalid'];
async function demo() {
  const args = process.argv.slice(2);
  const [mode, selected, policy, format] = args;
  if (
    args.length &&
    (args.length !== 4 ||
      mode !== '--report' ||
      !cases.includes(selected) ||
      !['strict', 'advisory'].includes(policy) ||
      !['json', 'text', 'markdown'].includes(format))
  )
    throw Error();
  const raw = mkdtempSync(join(tmpdir(), 'revive-ci-'));
  const created = lstatSync(raw, { bigint: true });
  const cwd = realpathSync.native(raw);
  function verify(path) {
    const stat = lstatSync(path, { bigint: true });
    assert(
      created.isDirectory() &&
        stat.isDirectory() &&
        created.dev > 0n &&
        created.ino > 0n &&
        stat.dev === created.dev &&
        stat.ino === created.ino,
    );
  }
  verify(raw);
  verify(cwd);
  try {
    execFileSync('git', ['init', '-q'], { cwd, stdio: 'pipe' });
    const dir = '.revive-checkpoints';
    const save = (path, text) =>
      writeFileSync(join(cwd, path), text, { flag: 'wx', mode: 0o600 });
    save('.gitignore', dir + '/\n');
    mkdirSync(join(cwd, dir), { mode: 0o700 });
    const baseline = dir + '/baseline.json';
    save(baseline, JSON.stringify(await fixture('baseline')));
    for (const name of selected ? [selected] : cases) {
      const current = dir + '/' + name + '.json';
      const unchanged = name === 'unchanged-unhealthy';
      save(
        current,
        name === 'invalid'
          ? '{}'
          : JSON.stringify(await fixture(unchanged ? 'missing-holder' : name)),
      );
      const run = (policy, format) => {
        verify(cwd);
        const result = spawnSync(
          process.execPath,
          [
            cli,
            'ci-check',
            '--checkpoint',
            unchanged ? current : baseline,
            '--current',
            current,
            '--policy',
            policy,
            '--format',
            format,
          ],
          { cwd, encoding: 'utf8', timeout: 30000 },
        );
        if (result.error || result.signal || ![0, 1, 2].includes(result.status))
          throw Error();
        return result;
      };
      if (selected) {
        const result = run(policy, format);
        process.stdout.write(result.stdout);
        process.stderr.write(result.stderr);
        return result.status;
      }
      for (const policy of ['strict', 'advisory']) {
        const result = run(policy, 'json');
        if (name === 'invalid') {
          assert.equal(result.status, 1);
          assert.equal(result.stdout, '');
          assert(result.stderr);
          process.stdout.write(name + ' ' + policy + ' rejected exit 1\n');
          continue;
        }
        const report = JSON.parse(result.stdout);
        const healthy = name === 'healthy';
        assert.equal(report.status, healthy ? 'healthy' : 'attention-required');
        assert.equal(result.status, healthy || policy === 'advisory' ? 0 : 2);
        assert.equal(report.exitCode, result.status);
        assert.equal(report.executable, false);
        assert.equal(report.resources.length, 6);
        process.stdout.write(
          [name, policy, report.status, 'exit', result.status].join(' ') + '\n',
        );
        if (name === 'healthy' && policy === 'strict')
          process.stdout.write(result.stdout);
      }
      if (name === 'missing-line' || name === 'blocked') {
        const result = run('strict', name === 'blocked' ? 'markdown' : 'text');
        assert.equal(result.status, 2);
        assert(result.stdout.includes('review-trustline'));
        process.stdout.write(result.stdout);
      }
    }
    return 0;
  } finally {
    verify(cwd);
    const detached = join(dirname(cwd), 'revive-ci-clean-' + randomUUID());
    renameSync(cwd, detached);
    verify(detached);
    rmSync(detached, { recursive: true });
  }
}
try {
  process.exitCode = await demo();
} catch {
  process.stderr.write(
    'Offline CI demonstration failed. Check arguments, Git and local build.\n',
  );
  process.exitCode = 1;
}
