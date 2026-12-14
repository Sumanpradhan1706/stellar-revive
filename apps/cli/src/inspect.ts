import { open } from 'node:fs/promises';
import {
  inspectPlan,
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
        ...report.resources.map(
          (r) =>
            r.id +
            ' | ' +
            r.state +
            ' | ' +
            r.reason +
            ' | ' +
            r.recommendation +
            (r.blockedBy.length
              ? ' | blocked by ' + r.blockedBy.join(', ')
              : ''),
        ),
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
