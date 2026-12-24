// Offline only. No signer, container, or HTTP transport. All envelopes are unsigned.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import {
  x,
  enc,
  hash,
  fixture,
  payment,
  decode,
} from '../soroban-rpc-interop/policy.mjs';
import {
  pins,
  boundary,
  infrastructure,
} from '../soroban-rpc-interop/runtime.mjs';
import { expectedReturn, commitment } from './prepare.mjs';
const wasm = payment(
  readFileSync(
    process.env.SR4C_FIXTURE === 'build'
      ? 'contracts/target/wasm32v1-none/release/payment.wasm'
      : '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
  ),
);
export const f = fixture('SR4-' + 'b'.repeat(64), wasm);
const zero = Buffer.alloc(32),
  ext = x.ExtensionPoint.v0();
const entry = (data, ledger) =>
  new x.LedgerEntry({
    data,
    ext: x.LedgerEntryExt.v0(),
    lastModifiedLedgerSeq: ledger,
  });
const bytes = (s) => Buffer.from(s, 'hex');
function effect(kind) {
  if (kind === 'upload')
    return x.LedgerEntryData.contractCode(
      new x.ContractCodeEntry({
        hash: bytes(hash(wasm)),
        code: wasm,
        ext: x.ContractCodeEntryExt.v0(),
      }),
    );
  const storage = ['Admin', 'Amount', 'Count'].map(
    (name, i) =>
      new x.ScMapEntry({
        key: x.ScVal.scvVec([x.ScVal.scvSymbol(name)]),
        val: [...f.args, x.ScVal.scvU64(0n)][i],
      }),
  );
  const val = x.ScVal.scvContractInstance(
    new x.ScContractInstance({
      executable: x.ContractExecutable.contractExecutableWasm(
        bytes(hash(wasm)),
      ),
      storage,
    }),
  );
  return x.LedgerEntryData.contractData(
    new x.ContractDataEntry({ ...f.instance.value, ext, val }),
  );
}
export function estimate(kind, ledger = 101, record = false) {
  const create = kind === 'create',
    key = create ? f.instance : f.code;
  const data = new x.SorobanTransactionData({
    ext: x.SorobanTransactionDataExt.v0(),
    resourceFee: record ? 500n : 510n,
    resources: new x.SorobanResources({
      footprint: new x.LedgerFootprint({
        readOnly: create ? [f.code] : [],
        readWrite: [key],
      }),
      instructions: record ? 20000 : 20542,
      diskReadBytes: 0,
      writeBytes: create ? 400 : 4436,
    }),
  });
  return {
    latestLedger: ledger,
    transactionData: enc(data),
    minResourceFee: String(data.resourceFee),
    results: [
      { auth: create ? [enc(f.auth)] : [], xdr: enc(expectedReturn(f, kind)) },
    ],
    stateChanges: [
      {
        key: enc(key),
        type: 'created',
        before: null,
        after: enc(entry(effect(kind), 0)),
      },
    ],
  };
}
function header(p, n, time, previous = zero, set = zero, results = zero) {
  return new x.LedgerHeader({
    ledgerVersion: p,
    previousLedgerHash: previous,
    scpValue: new x.StellarValue({
      txSetHash: set,
      closeTime: BigInt(time),
      upgrades: [],
      ext: x.StellarValueExt.stellarValueBasic(),
    }),
    txSetResultHash: results,
    bucketListHash: zero,
    ledgerSeq: n,
    totalCoins: 0n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 0n,
    baseFee: 100,
    baseReserve: 5000000,
    maxTxSetSize: 100,
    skipList: [zero, zero, zero, zero],
    ext: x.LedgerHeaderExt.v0(),
  });
}
function snapshot(h) {
  const protocol = h.ledgerVersion,
    p = pins[protocol],
    ledger = h.ledgerSeq,
    time = Number(h.scpValue.closeTime),
    id = commitment(h),
    headerXdr = enc(h);
  return {
    ledger,
    time,
    id,
    headerXdr,
    protocol,
    closeTime: String(time),
    checkedAt: time,
    baseFee: 100,
    baseReserve: 5000000,
    core: p.core,
    version: {
      version: p.rpc,
      commitHash: p.commit,
      captiveCoreVersion: p.core,
      protocolVersion: protocol,
    },
    health: 'healthy',
    closeTimeMs: null,
    networkFingerprint: hash(f.network),
    validator: boundary(
      protocol,
      { num: ledger, version: protocol, hash: id, closeTime: time },
      '1.2',
      headerXdr,
    ),
  };
}
const account = (value, ledger) =>
  entry(x.LedgerEntryData.account(value), ledger);
const changes = (a, b) => [
  x.LedgerEntryChange.ledgerEntryState(a),
  x.LedgerEntryChange.ledgerEntryUpdated(b),
];
function sequenceExt(n, time) {
  return x.AccountEntryExt.v1(
    new x.AccountEntryExtensionV1({
      liabilities: new x.Liabilities({ buying: 0n, selling: 0n }),
      ext: x.AccountEntryExtensionV1Ext.v2(
        new x.AccountEntryExtensionV2({
          numSponsored: 0,
          numSponsoring: 0,
          signerSponsoringIDs: [],
          ext: x.AccountEntryExtensionV2Ext.v3(
            new x.AccountEntryExtensionV3({
              ext,
              seqLedger: n,
              seqTime: BigInt(time),
            }),
          ),
        }),
      ),
    }),
  );
}
function emptyLedger(previous) {
  const { protocol, ledger, time, id } = previous;
  const set = x.GeneralizedTransactionSet.v1TxSet(
    new x.TransactionSetV1({
      previousLedgerHash: bytes(id),
      phases: [
        x.TransactionPhase.v0Components([]),
        x.TransactionPhase.parallelTxsComponent(
          new x.ParallelTxsComponent({ baseFee: null, executionStages: [] }),
        ),
      ],
    }),
  );
  const h = header(
    protocol,
    ledger + 1,
    time + 1,
    bytes(id),
    bytes(commitment(set)),
    bytes(commitment(new x.TransactionResultSet({ results: [] }))),
  );
  const block = snapshot(h);
  const meta = x.LedgerCloseMeta.v2(
    new x.LedgerCloseMetaV2({
      ext: x.LedgerCloseMetaExt.v0(),
      ledgerHeader: new x.LedgerHeaderHistoryEntry({
        hash: bytes(block.id),
        header: h,
        ext: x.LedgerHeaderHistoryEntryExt.v0(),
      }),
      txSet: set,
      txProcessing: [],
      upgradesProcessing: [],
      scpInfo: [],
      totalByteSizeOfLiveSorobanState: 0n,
      evictedKeys: [],
    }),
  );
  return {
    block,
    row: {
      sequence: block.ledger,
      ledgerCloseTime: String(block.time),
      headerXdr: enc(h),
      hash: block.id,
      metadataXdr: enc(meta),
    },
  };
}
export function controlled(protocol = 27, fault = '') {
  let block = snapshot(
    header(protocol, 100, Math.floor(Date.now() / 1000) - 10),
  );
  const rows = ledgerRows(),
    calls = [];
  let kind = 'upload',
    sealed,
    reply,
    history;
  const api = {
    calls,
    start() {
      return infrastructure(pins[protocol]);
    },
    snapshot() {
      return block;
    },
    seal(tx) {
      sealed = tx;
      return tx.unsigned;
    },
    resume() {},
    apply(unsigned, attempt) {
      attempt();
      calls.push(kind);
      if (fault === 'lost') throw Error(f.passphrase);
      if (fault === 'reject')
        return {
          status: 'ERROR',
          error: enc(
            new x.TransactionResult({
              feeCharged: 0n,
              result: x.TransactionResultResult.txBadSeq(),
              ext: x.TransactionResultExt.v0(),
            }),
          ),
        };
      const rowsBefore = [];
      if (fault === 'surround') {
        const empty = emptyLedger(block);
        block = empty.block;
        rowsBefore.push(empty.row);
      }
      const ledger = block.ledger + 1,
        time = block.time + 1,
        create = kind === 'create',
        key = create ? f.instance : f.code;
      const before = decode('LedgerEntryData', rows[0].xdr).account;
      const debit = new x.AccountEntry({
        ...before,
        balance: before.balance - 610n,
      });
      const applied = new x.AccountEntry({
        ...debit,
        seqNum: before.seqNum + 1n,
        ext: sequenceExt(ledger, time),
      });
      const refund = fault === 'zero' ? 0n : 10n;
      const final = new x.AccountEntry({
        ...applied,
        balance: applied.balance + refund,
      });
      const value = expectedReturn(f, kind);
      const success = commitment(
        new x.InvokeHostFunctionSuccessPreImage({
          returnValue: value,
          events: [],
        }),
      );
      const op = x.OperationResult.opInner(
        x.OperationResultTr.invokeHostFunction(
          fault === 'failed'
            ? x.InvokeHostFunctionResult.invokeHostFunctionTrapped()
            : x.InvokeHostFunctionResult.invokeHostFunctionSuccess(
                fault === 'successHash' ? zero : bytes(success),
              ),
        ),
      );
      const result = new x.TransactionResult({
        feeCharged: fault === 'charge' ? 599n : 610n - refund,
        result:
          fault === 'failed'
            ? x.TransactionResultResult.txFailed([op])
            : x.TransactionResultResult.txSuccess([op]),
        ext: x.TransactionResultExt.v0(),
      });
      const written = entry(effect(kind), ledger);
      const ttl = entry(
        x.LedgerEntryData.ttl(
          new x.TtlEntry({
            keyHash: fault === 'ttl' ? zero : bytes(commitment(key)),
            liveUntilLedgerSeq: ledger + 999,
          }),
        ),
        ledger,
      );
      const meta = x.TransactionMeta.v4(
        new x.TransactionMetaV4({
          ext,
          txChangesBefore: changes(
            account(debit, ledger),
            account(applied, ledger),
          ),
          txChangesAfter: [],
          operations:
            fault === 'failed'
              ? []
              : [
                  new x.OperationMetaV2({
                    ext,
                    changes: [written, ttl].map((d) =>
                      x.LedgerEntryChange.ledgerEntryCreated(d),
                    ),
                    events: [],
                  }),
                ],
          sorobanMeta:
            fault === 'failed'
              ? null
              : new x.SorobanTransactionMetaV2({
                  ext:
                    fault === 'split'
                      ? x.SorobanTransactionMetaExt.v1(
                          new x.SorobanTransactionMetaExtV1({
                            ext,
                            totalNonRefundableResourceFeeCharged: 300n,
                            totalRefundableResourceFeeCharged: 200n,
                            rentFeeCharged: 50n,
                          }),
                        )
                      : x.SorobanTransactionMetaExt.v0(),
                  returnValue: value,
                }),
          events: [],
          diagnosticEvents: [],
        }),
      );
      const pair = new x.TransactionResultPair({
        transactionHash: bytes(sealed.id),
        result,
      });
      const processing = new x.TransactionResultMetaV1({
        ext,
        result: pair,
        feeProcessing: changes(
          account(before, rows[0].lastModifiedLedgerSeq),
          account(debit, ledger),
        ),
        txApplyProcessing: meta,
        postTxApplyFeeProcessing:
          refund === 0n || fault === 'missingRefund'
            ? []
            : changes(account(applied, ledger), account(final, ledger)),
      });
      const set = x.GeneralizedTransactionSet.v1TxSet(
        new x.TransactionSetV1({
          previousLedgerHash: bytes(block.id),
          phases: [
            x.TransactionPhase.v0Components([]),
            x.TransactionPhase.parallelTxsComponent(
              new x.ParallelTxsComponent({
                baseFee: 100n,
                executionStages: [[[decode('TransactionEnvelope', unsigned)]]],
              }),
            ),
          ],
        }),
      );
      const h = header(
        protocol,
        ledger,
        time,
        bytes(block.id),
        fault === 'set' ? zero : bytes(commitment(set)),
        bytes(commitment(new x.TransactionResultSet({ results: [pair] }))),
      );
      block = snapshot(h);
      const close = x.LedgerCloseMeta.v2(
        new x.LedgerCloseMetaV2({
          ext: x.LedgerCloseMetaExt.v0(),
          ledgerHeader: new x.LedgerHeaderHistoryEntry({
            hash: bytes(block.id),
            header: h,
            ext: x.LedgerHeaderHistoryEntryExt.v0(),
          }),
          txSet: set,
          txProcessing: [processing],
          upgradesProcessing: [],
          scpInfo: [],
          totalByteSizeOfLiveSorobanState: 0n,
          evictedKeys: [],
        }),
      );
      history = {
        sequence: ledger,
        ledgerCloseTime: String(time),
        headerXdr: enc(h),
        hash: block.id,
        metadataXdr: enc(close),
      };
      reply = {
        status: fault === 'failed' ? 'FAILED' : 'SUCCESS',
        txHash: sealed.id,
        latestLedger: ledger,
        oldestLedger: 1,
        oldestLedgerCloseTime: '0',
        latestLedgerCloseTime: String(time),
        events: fault === 'failed' ? {} : { contractEventsXdr: [[]] },
        ledger,
        feeBump: false,
        applicationOrder: 1,
        createdAt: String(time),
        envelopeXdr: unsigned,
        resultXdr: enc(result),
        resultMetaXdr: enc(meta),
      };
      rows[0] = {
        ...rows[0],
        xdr: enc(x.LedgerEntryData.account(final)),
        lastModifiedLedgerSeq: ledger,
      };
      rows.splice(create ? 2 : 1, 0, {
        key: enc(key),
        xdr: enc(written.data),
        extXdr: enc(written.ext),
        lastModifiedLedgerSeq: ledger,
        liveUntilLedgerSeq: ledger + 999,
      });
      history = [...rowsBefore, history];
      if (fault === 'surround') {
        const empty = emptyLedger(block);
        block = empty.block;
        history.push(empty.row);
      }
      kind = 'create';
      return { status: 'PENDING' };
    },
    read(method, params) {
      switch (method) {
        case 'getNetwork':
          return { protocolVersion: protocol, passphrase: f.passphrase };
        case 'getLedgerEntries':
          return {
            latestLedger: block.ledger,
            entries: globalThis.structuredClone(rows),
          };
        case 'simulateTransaction':
          return estimate(kind, block.ledger, params.authMode === 'record');
        case 'getTransaction':
          return reply;
        case 'getLedgers':
          return { latestLedger: block.ledger, ledgers: history };
        default:
          throw Error();
      }
    },
  };
  return api;
}
function ledgerRows() {
  const root = new x.AccountEntry({
    accountId: f.account.value.accountId,
    balance: 1000000000000000000n,
    seqNum: 0n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 0, 0, 0),
    signers: [],
    ext: x.AccountEntryExt.v0(),
  });
  const c = x.ConfigSettingEntry;
  const settings = [
    c.configSettingContractMaxSizeBytes(128000),
    c.configSettingContractComputeV0(
      new x.ConfigSettingContractComputeV0({
        ledgerMaxInstructions: 25000000000n,
        txMaxInstructions: 250000000n,
        feeRatePerInstructionsIncrement: 100n,
        txMemoryLimit: 40000000,
      }),
    ),
    c.configSettingContractLedgerCostV0(
      new x.ConfigSettingContractLedgerCostV0({
        ledgerMaxDiskReadEntries: 10000,
        ledgerMaxDiskReadBytes: 10000000,
        ledgerMaxWriteLedgerEntries: 10000,
        ledgerMaxWriteBytes: 320000000,
        txMaxDiskReadEntries: 100,
        txMaxDiskReadBytes: 100000,
        txMaxWriteLedgerEntries: 100,
        txMaxWriteBytes: 3200000,
        feeDiskReadLedgerEntry: 5000n,
        feeWriteLedgerEntry: 20000n,
        feeDiskRead1Kb: 1000n,
        sorobanStateTargetSizeBytes: 32000000000n,
        rentFee1KbSorobanStateSizeLow: 1000n,
        rentFee1KbSorobanStateSizeHigh: 10000n,
        sorobanStateRentFeeGrowthFactor: 1,
      }),
    ),
    c.configSettingContractHistoricalDataV0(
      new x.ConfigSettingContractHistoricalDataV0({ feeHistorical1Kb: 100n }),
    ),
    c.configSettingContractEventsV0(
      new x.ConfigSettingContractEventsV0({
        txMaxContractEventsSizeBytes: 100000,
        feeContractEvents1Kb: 200n,
      }),
    ),
    c.configSettingContractBandwidthV0(
      new x.ConfigSettingContractBandwidthV0({
        ledgerMaxTxsSizeBytes: 50000000,
        txMaxSizeBytes: 500000,
        feeTxSize1Kb: 2000n,
      }),
    ),
    c.configSettingStateArchival(
      new x.StateArchivalSettings({
        maxEntryTtl: 10000,
        minTemporaryTtl: 100,
        minPersistentTtl: 4000,
        persistentRentRateDenominator: 1n,
        tempRentRateDenominator: 1n,
        maxEntriesToArchive: 10,
        liveSorobanStateSizeWindowSampleSize: 30,
        liveSorobanStateSizeWindowSamplePeriod: 64,
        evictionScanSize: 1,
        startingEvictionScanLevel: 1,
      }),
    ),
  ];
  return [
    x.LedgerEntryData.account(root),
    ...settings.map((s) => x.LedgerEntryData.configSetting(s)),
  ].map((data, i) => ({
    key: f.keys[i ? i + 2 : 0],
    xdr: enc(data),
    extXdr: enc(x.LedgerEntryExt.v0()),
    lastModifiedLedgerSeq: 1,
  }));
}
