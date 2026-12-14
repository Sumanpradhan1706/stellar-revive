// Check the wire representation before relying on a parsed result. Duplicate
// fields (including escaped names) can otherwise hide errors or entries.
export function parseResponse(source: string, integerFields: boolean): unknown {
  const value: unknown = JSON.parse(source);
  const scopes: Set<string>[] = [];
  for (const [token] of source.matchAll(
    /"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?/g,
  )) {
    // JSON.parse can round a fractional RPC ID or ledger to an integer.
    if (integerFields && /^[0-9-]/.test(token) && !/^\d+$/.test(token))
      throw new SyntaxError();
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key: string = JSON.parse(token.slice(0, -1));
      const scope = scopes.at(-1)!;
      if (scope.has(key)) throw new SyntaxError();
      scope.add(key);
    }
  }
  return value;
}
export async function readResponse(
  body: AsyncIterable<Uint8Array>,
  limit: number,
  integerFields = false,
) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) throw new SyntaxError();
    chunks.push(chunk);
  }
  return parseResponse(
    new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)),
    integerFields,
  );
}
