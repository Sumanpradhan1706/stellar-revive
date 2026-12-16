import { open } from 'node:fs/promises';
import {
  inspectPlan,
  inspectArtifact,
  loadPlan,
  MAX_BINDINGS_BYTES,
  type AccountInspector,
} from '@stellar-revive/core';
import type { CliIO } from './cli.js';

export async function readBindings(path: string) {
  try {
    const file = await open(path, 'r');
    try {
      if (!(await file.stat()).isFile()) throw new Error();
      const bytes = Buffer.alloc(MAX_BINDINGS_BYTES + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(
          bytes,
          offset,
          bytes.length - offset,
          offset,
        );
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > MAX_BINDINGS_BYTES) throw new Error();
      return new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(0, offset),
      );
    } finally {
      await file.close();
    }
  } catch {
    throw new Error(
      'Cannot read bindings. Supply a regular UTF-8 JSON file up to 16 KiB.',
    );
  }
}

export async function inspect(
  file: string,
  options: { bindings: string; json?: boolean },
  io: CliIO,
  inspector: AccountInspector,
) {
  const plan = await loadPlan(file);
  const report = await inspectPlan(
    plan,
    await readBindings(options.bindings),
    inspector,
    async (name, path) => (await inspectArtifact(file, name, path)).sha256,
  );
  const failed = report.resources.find(
    (r) => r.state === 'unknown' && r.reason !== 'identity-unbound',
  );
  if (options.json) io.out(JSON.stringify(report) + '\n');
  else
    io.out(
      [
        'StellarRevive — Resource Inspection',
        'Project: ' + report.project,
        'Network: ' + report.network,
        'Mode: ' + report.mode,
        ...report.resources.map((r) => {
          const parts: string[] = [r.id, r.state, r.reason, r.recommendation];
          if ('evidence' in r) {
            const e = r.evidence;
            parts.push(
              e.address,
              'deployer ' + r.deployerState,
              'application unverified',
              'local ' + (r.expectedHash ?? 'unavailable'),
            );
            if (e.kind === 'missing-instance') parts.push('ledger ' + e.ledger);
            if ('instance' in e && e.instance) {
              parts.push(
                'instance ledger ' +
                  e.instance.ledger +
                  ' live through ' +
                  (e.instance.liveUntilLedgerSeq ?? 'unknown'),
              );
              if ('hash' in e.instance)
                parts.push('executable ' + e.instance.hash);
            }
            if (e.kind === 'wasm')
              parts.push(
                'code ledger ' +
                  e.code.ledger +
                  ' live through ' +
                  (e.code.liveUntilLedgerSeq ?? 'unknown'),
              );
            if (e.kind === 'missing-code')
              parts.push('code ledger ' + e.codeLedger);
          }
          if ('code' in r)
            parts.push(`${r.code} (${r.assetType}) issuer ${r.issuer}`);
          if ('holder' in r) parts.push('holder ' + r.holder);
          if ('ledger' in r) parts.push('ledger ' + r.ledger);
          if ('observedState' in r)
            parts.push('line observed ' + r.observedState);
          if ('balance' in r)
            parts.push(
              `balance ${r.balance} / limit ${r.limit} (10^-7 units)`,
              `liabilities buy ${r.buyingLiabilities} sell ${r.sellingLiabilities}`,
              `flags ${r.flags}, clawback ${r.clawbackEnabled ? 'enabled' : 'disabled'}`,
              'last modified ' + r.lastModifiedLedgerSeq,
              'sponsorship ' + r.sponsorship,
            );
          if (r.blockedBy.length)
            parts.push('blocked by ' + r.blockedBy.join(', '));
          return parts.join(' | ');
        }),
        'Summary: ' +
          Object.entries(report.summary)
            .map(([k, v]) => k + '=' + v)
            .join(', '),
        'No blockchain writes performed.',
        '',
      ].join('\n'),
    );
  if (!failed) return 0;
  io.err('Inspection incomplete: ' + failed.reason + '\n');
  return failed.reason === 'network-identity-mismatch' ? 1 : 2;
}
