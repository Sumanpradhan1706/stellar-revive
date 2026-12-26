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
export const market = {
  blueprint,
  holder,
  issuer,
  admin,
  alternate,
  shop,
  hash,
};
export const scenarios = [
  'healthy',
  'missing-holder',
  'different-issuer',
  'missing-code',
  'incomplete',
  'simulated-reset',
  'blocked',
  'missing-instance',
];
export async function fixture(scenario) {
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
          ['blocked', 'missing-line'].includes(scenario)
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
