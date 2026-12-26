import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Search,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import { status, types, words, type Resource } from './model';
import { Badge, Icon, Select } from './ui';
type Sort = 'id' | 'type' | 'status' | 'current';
export function Resources({
  rows,
  open,
  initial,
}: {
  rows: Resource[];
  open: (id: string) => void;
  initial: string;
}) {
  const [query, setQuery] = useState(''),
    [kind, setKind] = useState(initial),
    [filter, setFilter] = useState(''),
    [order, setOrder] = useState<Sort>('id'),
    [asc, setAsc] = useState(true);
  const findings = Array.from(new Set(rows.map(status)));
  const value = (r: Resource) =>
    order === 'status' ? status(r) : (r[order] ?? '');
  const visible = rows
    .filter(
      (r) =>
        (!kind || kind === r.type) &&
        (!filter || status(r) === filter) &&
        r.id.includes(query.toLowerCase().trim()),
    )
    .sort((a, b) => value(a).localeCompare(value(b), 'en') * (asc ? 1 : -1));
  function reset() {
    setQuery('');
    setKind('');
    setFilter('');
    setOrder('id');
    setAsc(true);
  }
  function column(key: Sort, label: string) {
    const Arrow = key === order ? (asc ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <th
        scope="col"
        aria-sort={key === order ? (asc ? 'ascending' : 'descending') : 'none'}
      >
        <button
          onClick={() => {
            setOrder(key);
            setAsc(key === order ? !asc : true);
          }}
        >
          {label}
          <Arrow size={14} />
        </button>
      </th>
    );
  }
  return (
    <section className="surface explorer">
      <div className="filters">
        <label className="search">
          <Search size={18} />
          <input
            aria-label="Search resources"
            placeholder="Search resource ID…"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Select
          label="Resource type"
          options={{ '': 'All types', ...types }}
          value={kind}
          onChange={setKind}
        />
        <Select
          label="Finding"
          value={filter}
          options={{
            '': 'All statuses',
            ...Object.fromEntries(findings.map((k) => [k, k])),
          }}
          onChange={setFilter}
        />
        <button onClick={reset} className="reset">
          <RotateCcw size={15} />
          Reset
        </button>
      </div>
      <table>
        <caption className="sr-only">Synthetic resource observations</caption>
        <thead>
          <tr>
            {column('id', 'Resource ID')}
            {column('type', 'Type')}
            {column('status', 'Status')}
            {column('current', 'Current evidence')}
            <th aria-label="Open details" />
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.id} onClick={() => open(r.id)}>
              <td>
                <button className="item">
                  <Icon type={r.type} />
                  <code>{r.id}</code>
                </button>
              </td>
              <td>{types[r.type]}</td>
              <td>
                <Badge value={status(r)} />
              </td>
              <td>{words(r.current)}</td>
              <td>
                <ChevronRight size={16} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!visible.length && (
        <div className="empty">
          <Search />
          No resources match these filters.
          <button className="jump" onClick={reset}>
            Clear filters
          </button>
        </div>
      )}
      <footer role="status">
        Showing {visible.length} of {rows.length} resources
      </footer>
    </section>
  );
}
