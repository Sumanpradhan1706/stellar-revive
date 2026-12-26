// Synthetic public observations only. This example has no RPC client.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';
import assert from 'node:assert/strict';
import { fixture, scenarios } from './fixtures.mjs';

const cli = fileURLToPath(
  new URL('../../apps/cli/dist/index.js', import.meta.url),
);
const cwd = mkdtempSync(join(tmpdir(), 'revive-offline-'));
try {
  execFileSync('git', ['init', '-q'], { cwd });
  writeFileSync(join(cwd, '.gitignore'), '.revive-checkpoints/\n');
  mkdirSync(join(cwd, '.revive-checkpoints'), { mode: 0o700 });
  const save = async (name) => {
    const path = '.revive-checkpoints/' + name + '.json';
    writeFileSync(join(cwd, path), JSON.stringify(await fixture(name)) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return path;
  };
  const previous = await save('baseline');
  const selected = process.argv[2];
  if (selected && !scenarios.includes(selected))
    throw Error('Choose ' + scenarios.join(', '));
  for (const name of selected ? [selected] : scenarios) {
    const current = await save(name);
    const args = ['--checkpoint', previous, '--current', current];
    process.stdout.write('\nSynthetic scenario ' + name + '\n');
    for (const mode of ['diff', 'recover-plan']) {
      const result = spawnSync(
        process.execPath,
        [cli, mode, ...args, ...(mode === 'diff' ? ['--json'] : [])],
        { cwd, encoding: 'utf8' },
      );
      assert.equal(result.status, name === 'healthy' ? 0 : 2, result.stderr);
      if (mode === 'diff') {
        const report = JSON.parse(result.stdout);
        assert.equal(report.reset, 'not-inferred');
        assert.equal(report.changes.length, 6);
      } else {
        const expected = {
          healthy: 'no-action',
          'missing-holder': 'blocked by account:holder',
          'different-issuer': 'review-issuer',
          'missing-code': 'review-wasm-upload',
          incomplete: 'rpc-timeout',
          'simulated-reset': 'blocked by account:admin, trustline:holder:usd',
          blocked: 'review-trustline',
          'missing-instance': 'review-contract-creation',
        };
        assert(result.stdout.includes(expected[name]));
        process.stdout.write(result.stdout);
      }
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
