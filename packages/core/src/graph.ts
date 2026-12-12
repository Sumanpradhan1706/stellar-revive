import { BlueprintError } from './schema.js';
interface Vertex {
  id: string;
  dependencies: string[];
}

// Kosaraju: visit outgoing edges, then traverse the transpose in reverse finish order.
function cycles(
  remaining: Set<string>,
  out: Map<string, string[]>,
  nodes: ReadonlyMap<string, Vertex>,
) {
  const seen = new Set<string>();
  const finished: string[] = [];
  function visit(id: string) {
    if (!remaining.has(id) || seen.has(id)) return;
    seen.add(id);
    for (const next of out.get(id)!) visit(next);
    finished.push(id);
  }
  for (const id of remaining) visit(id);
  seen.clear();
  function collect(id: string, group: string[]) {
    if (!remaining.has(id) || seen.has(id)) return;
    seen.add(id);
    group.push(id);
    for (const dep of nodes.get(id)!.dependencies) collect(dep, group);
  }
  const groups: string[] = [];
  const blocked: string[] = [];
  for (const id of finished.reverse()) {
    if (seen.has(id)) continue;
    const group: string[] = [];
    collect(id, group);
    if (group.length > 1) groups.push('[' + group.sort().join(', ') + ']');
    else blocked.push(id);
  }
  return new BlueprintError(
    'Circular dependency detected in ' +
      groups.sort().join('; ') +
      (blocked.length
        ? '\nBlocked by cycles: ' + blocked.sort().join(', ')
        : ''),
  );
}

export function orderResources<T extends Vertex>(resources: readonly T[]) {
  const nodes = new Map<string, T>();
  const out = new Map<string, string[]>();
  const degree = new Map<string, number>();
  for (const resource of resources) {
    const { id, dependencies } = resource;
    if (nodes.has(id)) throw new BlueprintError('Duplicate resource ID ' + id);
    nodes.set(id, resource);
    out.set(id, []);
    degree.set(id, dependencies.length);
  }
  for (const { id, dependencies } of resources) {
    for (const dep of dependencies) {
      if (dep === id) throw new BlueprintError('Self-dependency on ' + id);
      const children = out.get(dep);
      if (!children)
        throw new BlueprintError(
          'Unknown prerequisite ' + dep + ' required by ' + id,
        );
      children.push(id);
    }
  }
  // Kahn with a linear minimum scan. The schema caps the graph at 400 nodes.
  const ready = new Set<string>();
  for (const [id, n] of degree) if (n === 0) ready.add(id);
  const steps: T[] = [];
  while (ready.size) {
    let first: string | undefined;
    for (const id of ready) if (first === undefined || id < first) first = id;
    if (first === undefined) break;
    ready.delete(first);
    degree.delete(first);
    steps.push(nodes.get(first)!);
    for (const next of out.get(first)!) {
      const n = degree.get(next)! - 1;
      degree.set(next, n);
      if (!n) ready.add(next);
    }
  }
  if (degree.size) throw cycles(new Set(degree.keys()), out, nodes);
  return steps;
}
