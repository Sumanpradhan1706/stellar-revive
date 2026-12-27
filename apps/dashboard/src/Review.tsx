import { useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpZA,
  ChevronRight,
  ChevronDown,
  CalendarClock,
  Route,
} from 'lucide-react';
import { status, words, related, types, type Resource } from './model';
import { Badge, Icon, Select } from './ui';
import { type Projection, type Navigate, type Pair } from './recovery';
type Props = { data: Projection; pair: Pair; go: Navigate };
const filters: Record<string, (r: Resource) => boolean> = {
  'All resources': () => true,
  'Needs review': (r) => r.attention,
  Missing: (r) => r.classification === 'missing' || r.ledger === 'missing',
  Changed: (r) =>
    r.classification === 'changed' ||
    r.ledger === 'changed' ||
    r.configuration === 'changed',
  'Identity conflict': (r) => r.classification === 'conflicting-identity',
  Blocked: (r) => r.blockedBy.length > 0,
  'Unknown or incomplete': (r) =>
    [r.classification, r.ledger, r.current].some(
      (v) =>
        !v ||
        [
          'unknown',
          'unavailable',
          'rpc-timeout',
          'rpc-unavailable',
          'issuer-unknown',
          'holder-unknown',
        ].includes(v),
    ),
};
export function Comparison({
  data,
  pair,
  open,
  go,
}: Props & { open: (id: string) => void }) {
  const [filter, choose] = useState('All resources'),
    [query, search] = useState(''),
    [reverse, sort] = useState(false);
  const rows = pair.resources.map((i) => data.rows[i]!);
  const visible = rows
    .filter(
      (r) => filters[filter]!(r) && r.id.includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en') * (reverse ? -1 : 1));
  return (
    <>
      <div className="snapshots">
        {[pair.baseline, pair.current].map((s, i) => (
          <article className="surface snapshot" key={i}>
            <div className="spread">
              <h2>
                <CalendarClock size={17} />
                {i ? 'Current' : 'Baseline'}
              </h2>
              <Badge value={s.complete ? 'Complete' : 'Incomplete'} />
            </div>
            <strong>Market · Testnet</strong>
            <time>
              {s.observedAt.replace('T', ' ').replace('.000Z', ' UTC')}
            </time>
            <p>
              {rows.length} resources · {s.attention}{' '}
              {i ? 'requiring attention' : 'baseline findings'}
            </p>
            <small>
              Shop live-until ledger · Instance {s.instanceTTL ?? 'unavailable'}{' '}
              · Code {s.codeTTL ?? 'unavailable'}
            </small>
          </article>
        ))}
      </div>
      <section className="surface review">
        <div className="spread">
          <h2>Checkpoint changes</h2>
          <div className="actions">
            <Badge value={words(pair.status)} />
            <button onClick={() => go('Recovery Plan')}>
              Review plan <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="actions">
          <input
            className="search"
            aria-label="Search comparison"
            placeholder="Search by logical ID"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <Select
            label="Filter changes"
            options={Object.fromEntries(
              Object.keys(filters).map((k) => [k, k]),
            )}
            value={filter}
            onChange={choose}
          />
          <button aria-pressed={reverse} onClick={() => sort(!reverse)}>
            {reverse ? <ArrowUpZA size={16} /> : <ArrowDownAZ size={16} />}
            Resource ID
          </button>
          <button
            onClick={() => {
              choose('All resources');
              search('');
              sort(false);
            }}
          >
            Reset
          </button>
        </div>
        <p role="status">
          {visible.length} of {rows.length} resources · Select a row to inspect
          evidence and downstream impact.
        </p>
        {visible.map((r) => (
          <button key={r.id} className="change" onClick={() => open(r.id)}>
            <span>
              <b>
                <Icon type={r.type} />
                {r.id}
              </b>
              <Badge value={status(r)} />
            </span>
            <span>
              <small>Baseline</small>
              {words(r.previous)}
            </span>
            <span>
              <small>Current</small>
              {words(r.current)}
            </span>
            <span>
              <small>Configuration / Ledger</small>
              {words(r.configuration)} / {words(r.ledger)}
            </span>
            <span>
              <small>{r.blockedBy.length ? 'Blocked by' : 'Finding'}</small>
              {r.blockedBy.join(', ') || words(r.reason)}
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
        {!visible.length && (
          <h2>No matching changes. Reset filters to see all resources.</h2>
        )}
      </section>
      <p className="muted">
        Observations are non-atomic. A timeout does not prove absence. Missing
        resources cannot establish a network reset.
      </p>
    </>
  );
}
export function Plan({
  data,
  pair,
  target,
  go,
  story,
}: Props & { target: string; story: string }) {
  const rows = pair.resources.map((i) => data.rows[i]!);
  const blocked = rows.filter((r) => r.blockedBy.length).length;
  const count = rows.filter((r) => r.attention).length;

  return (
    <>
      <section className="surface review">
        <div className="spread">
          <h2>
            <Route size={19} />
            Advisory only
          </h2>
          <Badge value={words(pair.status)} />
        </div>
        <div className="tally">
          {[
            [count, 'Need review'],
            [count - blocked, 'Direct findings'],
            [blocked, 'Dependency blocks'],
            [rows.filter((r) => r.action === 'no-action').length, 'No action'],
          ].map(([n, label]) => (
            <div key={label}>
              <strong>{n}</strong>
              {label}
            </div>
          ))}
        </div>
        <p>
          Verify authorization, submission history, reservations and actual
          application independently. No action here can be executed.
        </p>
        <div className="actions">
          <button className="primary" onClick={() => go('Recovery Lab')}>
            Open recovery simulation
          </button>
          <span>Separate lab fixture · {story}</span>
        </div>
      </section>
      <section className="surface review">
        <div className="spread">
          <h2>Dependency order</h2>
          <button className="jump" onClick={() => go('Compare')}>
            Compare evidence
          </button>
        </div>
        {rows.map((r, i) => {
          const downstream = [...related(rows, r.id).downstream];
          const links = (ids: string[]) =>
            ids.length
              ? ids.map((id) => (
                  <button
                    key={id}
                    className="jump"
                    onClick={() => go('Resources', '', id)}
                  >
                    {id}
                  </button>
                ))
              : 'None';
          return (
            <details
              key={r.id}
              className="planstep"
              open={
                target ? target === r.id : r.attention && !r.blockedBy.length
              }
            >
              <summary id={'step-' + r.id}>
                <small>0{i + 1}</small>
                <Icon type={r.type} />
                <span>
                  <b>{r.id}</b>
                  <small>
                    {types[r.type]} · {words(r.current)}
                  </small>
                </span>
                <strong>{words(r.action)}</strong>
                <Badge value={status(r)} />
                <ChevronDown size={16} />
              </summary>
              <div className="instructions">
                <h3>{words(r.reason)}</h3>
                <p>{r.decision}</p>
                <ul>
                  {r.preconditions.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                <div>Prerequisites · {links(r.dependencies)}</div>
                <div>Blocked by · {links(r.blockedBy)}</div>
                <div>Downstream · {links(downstream)}</div>
                <button
                  className="jump"
                  onClick={() => go('Resources', '', r.id)}
                >
                  Inspect {r.id} <ChevronRight size={15} />
                </button>
              </div>
            </details>
          );
        })}
      </section>
    </>
  );
}
