import {
  ArrowUpRight,
  ChevronRight,
  Layers3,
  CircleMinus,
  Ban,
  ScanEye,
  Clock3,
  ShieldCheck,
  TriangleAlert,
  Database,
} from 'lucide-react';
import {
  type Demo,
  nameOf,
  types,
  layout,
  edges,
  status,
  words,
} from './model';
import { Icon, Badge } from './ui';

function Terrain() {
  const lines = Array.from({ length: 34 }, (_, i) => {
    const points = Array.from({ length: 101 }, (_, j) => {
      const x = j * 6,
        y =
          86 +
          i * 2.35 -
          57 * Math.exp(-(((x - 400 - i * 4) / 98) ** 2)) -
          25 * Math.sin(x / 68 + i * 0.058) -
          14 * Math.cos(x / 45 - i * 0.066);
      return x + ',' + y.toFixed(1);
    });
    return (
      <polyline key={i} points={points.join(' ')} opacity={1 - i * 0.021} />
    );
  });
  return (
    <svg
      aria-hidden="true"
      className="terrain"
      viewBox="0 0 600 156"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="silk">
          <stop stopColor="#5143f9" stopOpacity="0" />
          <stop offset=".38" stopColor="#6054ee" />
          <stop offset=".68" stopColor="#b198ff" />
          <stop offset="1" stopColor="#6585ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 65 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 173) % 600}
          cy={(i * i * 47) % 139}
          r={i % 7 === 0 ? 1.5 : 0.75}
          fill="#b4a4fa"
          opacity=".65"
        />
      ))}
      <g stroke="url(#silk)" strokeWidth="1" fill="none">
        {lines}
      </g>
    </svg>
  );
}
function Preview({
  rows,
  open,
}: {
  rows: Demo['resources'];
  open: (id: string) => void;
}) {
  const nodes = layout(rows).map(({ r, x, y }) => ({
    r,
    x: 65 + x * 161,
    y: 104 + y * 112,
  }));
  return (
    <div className="preview dots">
      <svg
        viewBox="0 0 614 208"
        role="group"
        aria-label="Planner relationships from prerequisite to dependent"
      >
        <defs>
          <marker
            id="tip"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M0 0L8 4L0 8Z" fill="#9a89fb" />
          </marker>
        </defs>
        {edges(rows).map(({ source, target, blocked }) => {
          const a = nodes.find((n) => n.r.id === source)!,
            b = nodes.find((n) => n.r.id === target)!;
          return (
            <path
              key={source + target}
              d={`M${a.x + 60} ${a.y} C${a.x + 84} ${a.y} ${b.x - 84} ${b.y} ${b.x - 61} ${b.y}`}
              stroke={blocked ? '#f5ac66' : '#9382f5'}
              strokeWidth="2"
              strokeDasharray={blocked ? '5 4' : undefined}
              markerEnd="url(#tip)"
              fill="none"
            />
          );
        })}
        {nodes.map(({ r, x, y }) => (
          <g key={r.id} transform={`translate(${x - 59},${y - 23})`}>
            <rect
              width="118"
              height="46"
              rx="9"
              fill="#191d2b"
              stroke={r.attention ? '#efac6c' : '#404663'}
            />
            <foreignObject width="118" height="46">
              <button className="mini" onClick={() => open(r.id)}>
                <Icon type={r.type} size={18} />
                {nameOf(r)}
              </button>
            </foreignObject>
          </g>
        ))}
      </svg>
    </div>
  );
}
export function Overview({
  demo,
  go,
  open,
}: {
  demo: Demo;
  go: (page: string, kind?: string) => void;
  open: (id: string) => void;
}) {
  const rows = demo.resources,
    healthy = demo.status === 'healthy',
    issues = rows
      .filter((r) => r.attention)
      .sort((a, b) => a.blockedBy.length - b.blockedBy.length);
  const count = (s: string) => rows.filter((r) => status(r) === s).length;
  const categories = Object.keys(types).map((k) => ({
    k,
    n: rows.filter((r) => r.type === k).length,
  }));
  let offset = 0;
  const metrics = [
    ['Total resources', rows.length, Layers3, 'violet'],
    ['Missing', count('Missing'), CircleMinus, 'bad'],
    ['Blocked', count('Blocked'), Ban, 'blocked'],
    ['Needs review', issues.length, ScanEye, 'sky'],
  ] as const;
  return (
    <>
      <div className="hero surface">
        <Terrain />
        <div className="relative">
          <div className="flex items-center gap-3 flex-wrap">
            <h2>{words(demo.project)}</h2>
            <Badge value={words(demo.status)} />
          </div>
          <p>
            {healthy
              ? 'All resources match the baseline checkpoint.'
              : (issues.length === 1
                  ? '1 resource requires'
                  : issues.length + ' resources require') +
                ' attention. Inspect the findings below.'}
          </p>
          <div className="meta">
            <span>
              <Database size={15} />
              Checkpoint {demo.complete ? 'complete' : 'incomplete'}
            </span>
            <span>
              <Clock3 size={15} />
              <time dateTime={demo.observedAt}>
                {new Date(demo.observedAt).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                  timeZone: 'UTC',
                })}{' '}
                UTC
              </time>
            </span>
          </div>
        </div>
      </div>
      <div className="metrics">
        {metrics.map(([label, n, Glyph, color]) => (
          <article className="surface" key={label}>
            <span className={'metric ' + color}>
              <Glyph size={20} />
            </span>
            <div>
              <p>{label}</p>
              <strong>{n}</strong>
            </div>
          </article>
        ))}
      </div>
      <div className="split">
        <section className="surface inventory">
          <header>
            <h2>Resource health</h2>
            <button className="jump" onClick={() => go('Resources')}>
              Explore
              <ArrowUpRight size={15} />
            </button>
          </header>
          <div className="health">
            <div className="donut">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                {categories.map(({ k, n }) => {
                  const start = offset;
                  offset += (n / rows.length) * 100;
                  return (
                    <circle
                      key={k}
                      className={k}
                      r="52"
                      cx="60"
                      cy="60"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="11"
                      pathLength="100"
                      strokeDasharray={`${(100 * n) / rows.length - 1} 100`}
                      strokeDashoffset={-start}
                      transform="rotate(-90 60 60)"
                    />
                  );
                })}
              </svg>
              <div>
                <strong>{rows.length}</strong>Resources
              </div>
            </div>
            <div className="key">
              {categories.map(({ k, n }) => (
                <button key={k} onClick={() => go('Resources', k)}>
                  <i className={k} />
                  {types[k]}s<b>{n}</b>
                </button>
              ))}
            </div>
          </div>
          <div className="meter">
            <div className="flex justify-between">
              <span>{rows.length - issues.length} healthy</span>
              <span>
                {issues.length} {issues.length === 1 ? 'needs' : 'need'} review
              </span>
            </div>
            <div className="track">
              <div
                style={{
                  width:
                    ((rows.length - issues.length) / rows.length) * 100 + '%',
                }}
              />
            </div>
          </div>
        </section>
        <section className="surface dependency">
          <header>
            <h2>Dependency graph</h2>
            <button className="jump" onClick={() => go('Dependency Graph')}>
              Open graph
              <ArrowUpRight size={15} />
            </button>
          </header>
          <Preview rows={rows} open={open} />
        </section>
      </div>
      <section className="surface findings">
        <header>
          <h2>
            Priority findings <small>{issues.length}</small>
          </h2>
        </header>
        {healthy ? (
          <div className="item clear">
            <ShieldCheck size={28} />
            <div>
              <strong>No findings to review</strong>
              <p>All {rows.length} resources passed the strict assessment.</p>
            </div>
          </div>
        ) : (
          issues.map((r) => (
            <button key={r.id} className="finding" onClick={() => open(r.id)}>
              <TriangleAlert size={17} />
              <code>{r.id}</code>
              <span>{words(r.reason)}</span>
              <Badge value={status(r)} />
              <ChevronRight size={16} />
            </button>
          ))
        )}
      </section>
    </>
  );
}
