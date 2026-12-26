export * from './artifact.js';
export * from './deployment.js';
export {
  submitDeployment,
  reconcileDeployment,
} from './deployment-execution.js';
import { open } from 'node:fs/promises';
export {
  parseBindings,
  MAX_BINDINGS_BYTES,
  type ValidateAddress,
} from './bindings.js';
export * from './inspection.js';
export {
  captureCheckpoint,
  parseCheckpoint,
  MAX_CHECKPOINT_BYTES,
  type Checkpoint,
  type PublicSample,
} from './checkpoint.js';
export * from './recovery.js';
export * from './ci.js';
export {
  beginRecovery,
  verifyRecovery,
  type RecoverySession,
  type RecoveryReport,
} from './recovery-session.js';
import { parseDocument, visit, isAlias } from 'yaml';
import { BlueprintError } from './schema.js';
import { prepareBlueprint } from './planner.js';
export { BlueprintError, type Blueprint } from './schema.js';
export {
  blueprintSchema,
  createPlan,
  resolveClassic,
  type ClassicAsset,
  type TrustlineQuery,
  type Resource,
  type ProvisioningPlan,
} from './planner.js';
export const MAX_BLUEPRINT_BYTES = 64 * 1024;

function parseDocumentAndPlan(source: string) {
  if (Buffer.byteLength(source, 'utf8') > MAX_BLUEPRINT_BYTES)
    throw new BlueprintError('Blueprint exceeds the 64 KiB size limit.');
  let value: unknown;
  try {
    const document = parseDocument(source, {
      schema: 'core',
      customTags: [],
      uniqueKeys: true,
      prettyErrors: false,
    });
    if (document.errors.length || document.warnings.length)
      throw new Error('Invalid YAML');
    visit(document, (_key, node) => {
      if (
        isAlias(node) ||
        (node && typeof node === 'object' && 'tag' in node && node.tag)
      )
        throw new Error('Aliases and explicit tags are not supported');
    });
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    // Do not echo source text: a mistaken blueprint could contain credentials.
    throw new BlueprintError(
      'Invalid YAML: use one document, unique keys, and no aliases or explicit tags.',
    );
  }
  return prepareBlueprint(value);
}

export function parseBlueprint(source: string) {
  return parseDocumentAndPlan(source).blueprint;
}

async function readAndPlan(path: string) {
  let source: string;
  try {
    const file = await open(path, 'r');
    try {
      if (!(await file.stat()).isFile())
        throw new BlueprintError('Blueprint path must be a regular file.');
      const buffer = Buffer.alloc(MAX_BLUEPRINT_BYTES + 1);
      let total = 0;
      while (total < buffer.length) {
        const { bytesRead } = await file.read(
          buffer,
          total,
          buffer.length - total,
          total,
        );
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      if (total > MAX_BLUEPRINT_BYTES)
        throw new BlueprintError('Blueprint exceeds the 64 KiB size limit.');
      source = buffer.subarray(0, total).toString('utf8');
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof BlueprintError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    throw new BlueprintError(
      code === 'ENOENT'
        ? `Blueprint file not found: ${path}`
        : `Cannot read blueprint file: ${path}`,
    );
  }
  return parseDocumentAndPlan(source);
}
export async function loadBlueprint(path: string) {
  return (await readAndPlan(path)).blueprint;
}
export async function loadPlan(path: string) {
  return (await readAndPlan(path)).plan;
}

export * from './provision.js';
export * from './transactions.js';
export * from './lifecycle.js';
export * from './attempts.js';
export * from './creation.js';
