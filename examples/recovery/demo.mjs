// Synthetic public observations only. This example has no RPC client.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';
import assert from 'node:assert/strict';
import {
  captureCheckpoint,
  parseBlueprint,
} from '../../packages/core/dist/index.js';
import { accountInspector } from '../../packages/stellar-adapter/dist/index.js';

const blueprint = parseBlueprint(`version: 1
project: market
network: testnet
accounts: [{name: holder}, {name: issuer}, {name: admin}]
assets: [{name: usd, code: USD, issuer: issuer}]
trustlines: [{account: holder, asset: usd}]
contracts:
  - {name: shop, wasm: shop.wasm, deployer: admin, dependsOn: ["trustline:holder:usd"]}
`);
const holder = 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H';
const issuer = 'GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA';
const admin = 'GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC';
const alternate = 'GACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAJJHP';
const shop = 'CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR';
const hash = 'a'.repeat(64);
const scenarios = [
  'healthy',
  'missing-holder',
  'different-issuer',
  'missing-code',
  'incomplete',
  'simulated-reset',
  'blocked',
  'missing-instance',
];
async function fixture(scenario) {
  const baseline = scenario === 'baseline',
    ledger = baseline ? 100 : 101;
  const entry = { ledger, modified: 90, liveUntilLedgerSeq: 150, hash };
  const accounts = {
    holder,
    issuer: scenario === 'different-issuer' ? alternate : issuer,
    admin,
  };
  const bindings = JSON.stringify({
    version: 1,
    project: 'market',
    network: 'testnet',
    accounts,
    contracts: { shop },
  });
  const reader = {
    valid: accountInspector.valid,
    validContract: accountInspector.validContract,
    protocols: new Map([
      ['accounts', 30],
      ['lines', 30],
      [shop, 30],
    ]),
    sequences: new Map(
      Object.values(accounts).map((a) => [a, '9007199254740993']),
    ),
    lookup: async (_, addresses) =>
      new Map(
        addresses.map((address) => [
          address,
          scenario === 'incomplete'
            ? { state: 'unknown', reason: 'rpc-timeout' }
            : scenario === 'simulated-reset' ||
                (scenario === 'missing-holder' && address === holder)
              ? { state: 'absent', ledger }
              : {
                  state: 'present',
                  ledger,
                  balanceStroops: '9007199254740993',
                },
        ]),
      ),
    trustlines: async (_, queries) =>
      new Map(
        queries.map((q) => [
          q.id,
          scenario === 'blocked'
            ? { ...q, state: 'absent', ledger }
            : {
                ...q,
                state: 'present',
                ledger,
                lastModifiedLedgerSeq: 90,
                balance: '10',
                limit: '100',
                buyingLiabilities: '0',
                sellingLiabilities: '0',
                flags: 1,
                sponsorship: 'unavailable',
              },
        ]),
      ),
    contract: async (_, address) => {
      if (scenario === 'incomplete')
        return { address, kind: 'unknown', reason: 'rpc-unavailable' };
      if (scenario === 'missing-code')
        return {
          address,
          kind: 'missing-code',
          instance: entry,
          codeLedger: ledger,
        };
      if (['missing-instance', 'blocked', 'simulated-reset'].includes(scenario))
        return { address, kind: 'missing-instance', ledger };
      return { address, kind: 'wasm', instance: entry, code: entry };
    },
  };
  return captureCheckpoint(
    blueprint,
    bindings,
    reader,
    async () => hash,
    () => new Date(baseline ? '2026-01-01T00:00:00Z' : '2026-01-01T00:01:00Z'),
  );
}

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
