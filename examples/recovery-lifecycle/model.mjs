import { market } from '../recovery/fixtures.mjs';
import { captureCheckpoint } from '../../packages/core/dist/index.js';
import { accountInspector } from '../../packages/stellar-adapter/dist/index.js';

// Fixed fixture identities only. The hash represents a reviewed synthetic
// artifact, never bytes supplied by an operator.
const { blueprint, holder, issuer, admin, alternate, shop, hash } = market;
const reviewed = Object.freeze({
  id: 'contract:shop',
  address: 'CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR',
  artifact: 'a'.repeat(64),
});
export function world() {
  let ledger = 99;
  const accounts = { holder, issuer, admin };
  const funds = new Map(
    Object.values(accounts).map((a) => [a, '9007199254740993']),
  );
  const model = {
    accounts,
    funds,
    line: true,
    authorized: true,
    created: false,
    code: true,
    instance: true,
    unknown: false,
  };
  async function inspect() {
    ledger++;
    const bindings = JSON.stringify({
      version: 1,
      project: 'market',
      network: 'testnet',
      accounts,
      contracts: { shop },
    });
    const entry = { ledger, modified: 90, liveUntilLedgerSeq: 150, hash };
    return captureCheckpoint(
      blueprint,
      bindings,
      {
        valid: accountInspector.valid,
        validContract: accountInspector.validContract,
        protocols: new Map([
          ['accounts', 30],
          ['lines', 30],
          [shop, 30],
        ]),
        sequences: new Map(
          [...funds].map(([a, b]) => [
            a,
            b === '50' ? '1' : '9007199254740993',
          ]),
        ),
        lookup: async (_, addresses) =>
          new Map(
            addresses.map((a) => [
              a,
              model.unknown && a === issuer
                ? { state: 'unknown', reason: 'rpc-timeout' }
                : funds.has(a)
                  ? { state: 'present', ledger, balanceStroops: funds.get(a) }
                  : { state: 'absent', ledger },
            ]),
          ),
        trustlines: async (_, queries) =>
          new Map(
            queries.map((q) => [
              q.id,
              !model.line
                ? { ...q, state: 'absent', ledger }
                : {
                    ...q,
                    state: 'present',
                    ledger,
                    lastModifiedLedgerSeq: model.created
                      ? ledgerOfCreation
                      : 90,
                    balance: model.created ? '0' : '10',
                    limit: '100',
                    buyingLiabilities: '0',
                    sellingLiabilities: '0',
                    flags: model.authorized ? 1 : 0,
                    sponsorship: 'unavailable',
                  },
            ]),
          ),
        contract: async (_, address) => {
          if (!model.instance)
            return { address, kind: 'missing-instance', ledger };
          if (!model.code)
            return {
              address,
              kind: 'missing-code',
              instance: entry,
              codeLedger: ledger,
            };
          return {
            address,
            kind: 'wasm',
            instance: { ...entry, modified: instanceModified },
            code: { ...entry, modified: codeModified },
          };
        },
      },
      async () => reviewed.artifact,
      () => new Date(Date.UTC(2026, 0, 1, 0, ledger - 100)),
    );
  }
  let ledgerOfCreation,
    instanceModified = 90,
    codeModified = 90;
  function apply(step) {
    if (
      step.id.startsWith('contract:') &&
      (step.id !== reviewed.id ||
        shop !== reviewed.address ||
        hash !== reviewed.artifact)
    )
      throw Error('Unexpected synthetic artifact or address');
    switch (step.action) {
      case 'review-account': {
        const address = accounts[step.id.split(':')[1]];
        if (!address || funds.has(address)) throw Error('Invalid provisioning');
        funds.set(address, '50');
        break;
      }
      case 'review-trustline':
        if (
          !funds.has(holder) ||
          !funds.has(issuer) ||
          accounts.issuer !== issuer ||
          model.line
        )
          throw Error('Invalid line');
        model.line = true;
        model.created = true;
        model.authorized = false;
        ledgerOfCreation = ledger + 1;
        break;
      case 'review-wasm-upload':
        if (step.id !== 'contract:shop' || model.code || !model.instance)
          throw Error('Invalid upload');
        model.code = true;
        codeModified = ledger + 1;
        break;
      case 'review-contract-creation':
        if (step.id !== 'contract:shop' || !model.code || model.instance)
          throw Error('Invalid instance');
        model.instance = true;
        instanceModified = ledger + 1;
        break;
      default:
        throw Error('Unsupported effect');
    }
  }
  function disrupt(name) {
    if (
      [
        'missing-account',
        'multi',
        'failed-prerequisite',
        'interrupted',
        'false-success',
      ].includes(name)
    )
      funds.delete(holder);
    if (name === 'multi') funds.delete(issuer);
    if (['missing-line', 'partial', 'multi'].includes(name)) model.line = false;
    if (['missing-instance', 'multi'].includes(name)) model.instance = false;
    if (name === 'missing-code') model.code = false;
    if (name === 'conflict') {
      accounts.issuer = alternate;
      funds.set(alternate, '0');
    }
    if (name === 'incomplete') model.unknown = true;
  }
  return { model, inspect, disrupt, apply };
}
