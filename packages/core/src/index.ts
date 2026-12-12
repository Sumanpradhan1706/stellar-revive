import { open } from 'node:fs/promises';
import { parseDocument, visit, isAlias } from 'yaml';
import { z } from 'zod';

export class BlueprintError extends Error {}
export const MAX_BLUEPRINT_BYTES = 64 * 1024;
const name = z
  .string()
  .min(1)
  .max(63)
  .regex(
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    'Use lowercase letters, digits and single hyphens; start with a letter.',
  );
export const blueprintSchema = z
  .strictObject({
    version: z.literal(1),
    project: name,
    network: z.literal('testnet'),
    accounts: z.array(z.strictObject({ name })).min(1).max(100),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    value.accounts.forEach((account, index) => {
      if (seen.has(account.name))
        context.addIssue({
          code: 'custom',
          path: ['accounts', index, 'name'],
          message: 'Duplicate account name.',
        });
      seen.add(account.name);
    });
  });
export type Blueprint = z.infer<typeof blueprintSchema>;

export function parseBlueprint(source: string): Blueprint {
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
  const result = blueprintSchema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      // Report only schema-controlled locations, never arbitrary input keys/values.
      const path =
        issue.path
          .filter(
            (part) =>
              typeof part === 'number' ||
              ['version', 'project', 'network', 'accounts', 'name'].includes(
                String(part),
              ),
          )
          .join('.') || 'blueprint';
      const message =
        issue.code === 'unrecognized_keys'
          ? 'Unexpected properties are not allowed.'
          : issue.path[0] === 'network'
            ? 'Only testnet is supported; Mainnet is prohibited.'
            : issue.path[0] === 'version'
              ? 'Supported version is 1.'
              : issue.message;
      return `${path}: ${message}`;
    });
    throw new BlueprintError(`Invalid blueprint:\n${issues.join('\n')}`);
  }
  return result.data;
}

export async function loadBlueprint(path: string): Promise<Blueprint> {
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
  return parseBlueprint(source);
}
