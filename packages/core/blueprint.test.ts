import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadBlueprint,
  parseBlueprint,
  MAX_BLUEPRINT_BYTES,
} from './src/index.js';
const valid =
  'version: 1\nproject: stellar-revive-demo\nnetwork: testnet\naccounts:\n  - name: admin\n  - name: developer\n';
describe('blueprints', () => {
  it('bounds file reads at 64 KiB', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'revive-size-'));
    try {
      const path = join(directory, 'large.yaml');
      await writeFile(path, valid + ' '.repeat(MAX_BLUEPRINT_BYTES));
      await expect(loadBlueprint(path)).rejects.toThrow('64 KiB');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('returns typed valid configuration', () =>
    expect(parseBlueprint(valid)).toEqual({
      version: 1,
      assets: [],
      trustlines: [],
      contracts: [],
      project: 'stellar-revive-demo',
      network: 'testnet',
      accounts: [{ name: 'admin' }, { name: 'developer' }],
    }));
  it.each([
    ['malformed YAML', 'accounts: ['],
    ['missing fields', 'version: 1'],
    ['unsupported version', valid.replace('version: 1', 'version: 2')],
    ['unsupported network', valid.replace('testnet', 'local')],
    ['Mainnet', valid.replace('testnet', 'mainnet')],
    ['duplicate accounts', valid.replace('developer', 'admin')],
    ['root property', valid + 'secret: forbidden\n'],
    ['account private key', valid + '    privateKey: forbidden\n'],
    [
      'invalid project name',
      valid.replace('stellar-revive-demo', 'Bad project'),
    ],
    ['invalid account name', valid.replace('admin', '../admin')],
    ['empty accounts', valid.replace(/accounts:[\s\S]*/, 'accounts: []')],
    ['duplicate YAML keys', valid + 'network: testnet\n'],
    ['custom tag', valid.replace('admin', '!secret admin')],
    ['explicit standard tag', valid.replace('admin', '!!str admin')],
    [
      'aliases',
      valid.replace('admin', '&name admin').replace('developer', '*name'),
    ],
    ['multiple documents', valid + '---\n' + valid],
    ['oversized input', ' '.repeat(MAX_BLUEPRINT_BYTES + 1)],
  ])('rejects %s', (_label, source) =>
    expect(() => parseBlueprint(source)).toThrow(),
  );
  it('does not echo credential-like unknown keys', () => {
    try {
      parseBlueprint(valid + 'DO_NOT_ECHO: secret-value\n');
    } catch (error) {
      expect(String(error)).not.toMatch(/DO_NOT_ECHO|secret-value/);
    }
  });
  it('reports missing files', async () =>
    expect(loadBlueprint('missing-sr001-blueprint.yaml')).rejects.toThrow(
      'file not found',
    ));
  it('reads the example', async () =>
    expect(
      (await loadBlueprint('examples/minimal/revive.yaml')).accounts,
    ).toHaveLength(2));
  it('rejects directories', async () =>
    expect(loadBlueprint('examples')).rejects.toThrow('regular file'));
});
