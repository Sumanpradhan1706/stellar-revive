import { mark } from './entries';
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  GitCompareArrows,
  ListChecks,
  PanelsTopLeft,
  Boxes,
  Workflow,
  Info,
  PanelLeft,
  Menu,
  ChevronRight,
  FlaskConical,
  WifiOff,
  LockKeyhole,
  BookOpen,
  ArrowUpRight,
  ShieldCheck,
} from 'lucide-react';
import { related, load, scenarios, type Demo } from './model';
import { Drawer, Details, Select } from './ui';
import { Overview } from './Overview';
import { Resources } from './Resources';
import {
  loadRecovery,
  type Projection,
  materialize,
  labOptions,
  equivalents,
} from './recovery';
import { Comparison, Plan } from './Review';
const RecoveryLab = lazy(() => import('./Lab'));
const Graph = lazy(() => import('./Graph').then((m) => ({ default: m.Graph })));
const pages = [
  ['Overview', PanelsTopLeft],
  ['Resources', Boxes],
  ['Dependency Graph', Workflow],
  ['Compare', GitCompareArrows],
  ['Recovery Plan', ListChecks],
  ['Recovery Lab', FlaskConical],
  ['About', Info],
] as const;
function About() {
  return (
    <article className="surface about">
      <div className="item">
        <img width="44" height="44" src={mark} alt="" />
        <h2>StellarRevive</h2>
      </div>
      <p>
        Inspect, understand and verify Stellar Testnet recovery. This
        independent open-source tool helps developers review their environment
        before making changes.
      </p>
      <h3>What’s in Market?</h3>
      <p>
        Three public account fixtures represent the administrator, holder and
        issuer. The issuer defines USD. A trustline connects the holder to USD.
        The shop contract depends on its administrator and the trustline.
      </p>
      <h3>Reading the evidence</h3>
      <p>
        Core compares a validated baseline with a synthetic scenario. Unknown
        observations cannot prove absence. An unresolved prerequisite can block
        a dependent even when the dependent’s own code matches.
      </p>
      <h3>Limits of verification</h3>
      <p>
        The CLI can compare a third observation against recovery objectives. A
        new account can meet an existence goal while its balance and sequence
        still differ. Matching code cannot prove initialization, ownership or
        restored storage. Observations are non-atomic. Checkpoint checksums
        cannot authenticate sources or establish a network reset.
      </p>
      <h3>Offline by design</h3>
      <p>
        This viewer uses only bundled synthetic summaries. No uploads, live
        reads, wallets, transaction execution or blockchain writes. These
        fixtures cannot establish live recovery or deployment readiness.
      </p>
      <h3>Documentation on GitHub</h3>
      {Object.entries({
        ENVIRONMENT_RECOVERY: 'Environment checkpoints',
        CI_INTEGRATION: 'Strict assessment',
        RECOVERY_LIFECYCLE: 'Recovery lifecycle',
      }).map(([path, title]) => (
        <a
          className="jump"
          target="_blank"
          rel="noopener noreferrer"
          key={path}
          href={
            'https://github.com/Sumanpradhan1706/stellar-revive/blob/4db349a10938370635c5078b181751f808627b29/docs/' +
            path +
            '.md'
          }
        >
          <BookOpen size={16} />
          {title}
          <ArrowUpRight size={15} />
        </a>
      ))}
    </article>
  );
}
function Notice() {
  return (
    <div className="safety">
      <LockKeyhole size={16} />
      <span>No transaction execution or blockchain writes</span>
    </div>
  );
}
type Route = { page: string; scenario: string };
function readRoute(data: Demo[], recovery: Projection): Route | null {
  const params = new URLSearchParams(window.location.search);
  if (['view', 'market', 'lab'].some((name) => params.getAll(name).length > 1))
    return null;
  const page = params.get('view') ?? 'Overview';
  if (!pages.some(([name]) => name === page)) return null;
  const market = params.get('market'),
    lab = params.get('lab');
  if (page === 'Recovery Lab') {
    // The original website tour links to the default Lab with market=healthy.
    if (market !== null && !(market === 'healthy' && lab === null)) return null;
    const scenario = lab ?? 'multi';
    return recovery.labs.some((l) => l.key === scenario)
      ? { page, scenario }
      : null;
  }
  if (lab !== null) return null;
  const scenario = market ?? 'healthy';
  const valid =
    data.some((d) => d.key === scenario) ||
    recovery.labs.some((l) => l.evidence && 'lab:' + l.key === scenario);
  return valid ? { page, scenario } : null;
}
function Workspace({ data, recovery }: { data: Demo[]; recovery: Projection }) {
  const [target, setTarget] = useState('');
  const [route, setRoute] = useState(() => readRoute(data, recovery));
  const [kind, setKind] = useState(''),
    [collapsed, setCollapsed] = useState(false),
    [mobile, setMobile] = useState(false),
    [detail, setDetail] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    function restore() {
      setRoute(readRoute(data, recovery));
      resetView();
      setMobile(false);
      requestAnimationFrame(() =>
        title.current?.focus({ preventScroll: true }),
      );
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [data, recovery]);
  function navigate(page: string, scenario: string) {
    if (route?.page === page && route.scenario === scenario) return;
    const url = new URL(window.location.href);
    const lab = page === 'Recovery Lab';
    url.searchParams.set('view', page);
    url.searchParams.delete(lab ? 'market' : 'lab');
    url.searchParams.set(lab ? 'lab' : 'market', scenario);
    if (route) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    setRoute({ page, scenario });
    resetView();
  }
  if (!route)
    return (
      <main id="main" className="content">
        <article className="surface about">
          <h1 ref={title} tabIndex={-1}>
            Scenario unavailable
          </h1>
          <p role="alert">
            This demo scenario is unavailable. Choose a valid scenario to
            continue.
          </p>
          <p>Offline synthetic Testnet demo</p>
          <Notice />
          <div className="actions">
            <button
              className="primary"
              onClick={() => {
                navigate('Overview', 'healthy');
                requestAnimationFrame(() => title.current?.focus());
              }}
            >
              Open default demonstration
            </button>
          </div>
        </article>
      </main>
    );
  const { page, scenario } = route;
  const inLab = page === 'Recovery Lab',
    review = page === 'Compare' || page === 'Recovery Plan';
  const labKey = inLab ? scenario : 'multi',
    key = inLab ? 'healthy' : scenario;
  const lab = recovery.labs.find((l) => l.key === labKey)!;
  const linked = recovery.labs.find((l) => 'lab:' + l.key === key);
  const pair =
    linked?.evidence?.pair ?? recovery.market.find((m) => m.key === key)!;
  const demo = linked
    ? materialize(recovery, pair, key)
    : data.find((d) => d.key === key)!;
  const options = {
    ...scenarios,
    ...Object.fromEntries(
      recovery.labs
        .filter((l) => l.evidence && (review || l === linked))
        .map((l) => ['lab:' + l.key, 'Lab · ' + labOptions[l.key]]),
    ),
  };
  function resetView() {
    setKind('');
    setTarget('');
    setDetail('');
  }
  const selected = demo.resources.find((r) => r.id === detail);
  function go(next: string, type = '', id = '') {
    let selection = scenario;
    if (inLab && next !== 'Recovery Lab')
      selection = lab.evidence ? 'lab:' + labKey : 'healthy';
    if (next === 'Recovery Lab' && !inLab)
      selection =
        linked?.key ??
        (page === 'Recovery Plan' ? (equivalents[key] ?? key) : 'multi');
    navigate(next, selection);
    setTarget(id);
    setDetail(next === 'Resources' ? id : '');
    setKind(type);
    setMobile(false);
    requestAnimationFrame(() => {
      if (id && next === 'Recovery Plan') {
        document.getElementById('step-' + id)?.focus();
      } else if (!id || next !== 'Resources') {
        title.current?.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      }
    });
  }
  const nav = (
    <nav aria-label="Dashboard">
      {pages.map(([name, Glyph]) => (
        <button
          className="nav"
          title={name}
          key={name}
          aria-label={name}
          aria-current={name === page ? 'page' : undefined}
          onClick={() => go(name)}
        >
          <Glyph size={19} />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  );
  return (
    <div className={collapsed ? 'app collapsed' : 'app'}>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <aside>
        <div className="brand">
          <img src={mark} alt="" width="34" height="34" />
          <span>StellarRevive</span>
        </div>
        <div className="eyebrow">Workspace</div>
        {nav}
        <div className="railbottom">
          <div className="readonly">
            <ShieldCheck size={18} />
            Read-only mode
          </div>
          <Notice />
        </div>
      </aside>
      <div className="workspace">
        <div className="top">
          <button
            className="tool desktop"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={19} />
          </button>
          <button
            className="tool mobile"
            aria-label="Open navigation"
            onClick={() => setMobile(true)}
          >
            <Menu size={21} />
          </button>
          <div className="crumb">
            <strong>Market</strong>
            <ChevronRight size={14} />
            {page}
          </div>
          <div className="context">
            <span className="synthetic">
              <FlaskConical size={15} />
              Synthetic demo
            </span>
            <span className="network">
              <i />
              Testnet
            </span>
            <span>
              <WifiOff size={15} />
              Offline
            </span>
          </div>
        </div>
        <div className="compactNotice">
          <Notice />
        </div>
        <main id="main">
          <div className="pagehead">
            <h1 ref={title} tabIndex={-1}>
              {page}
            </h1>
            <div className="scenario">
              <span>Scenario</span>
              <Select
                label="Scenario"
                value={scenario}
                options={inLab ? labOptions : options}
                onChange={(value) => navigate(page, value)}
              />
            </div>
          </div>
          <div className="sr-only" role="status">
            {inLab ? labOptions[labKey] : options[key] + ' ' + demo.status}
          </div>
          <div className="content" key={(inLab ? labKey : key) + page}>
            {inLab ? (
              <Suspense
                fallback={<p role="status">Loading synthetic timeline…</p>}
              >
                <RecoveryLab
                  data={recovery}
                  lab={lab}
                  go={go}
                  guide={() => navigate(page, 'multi')}
                />
              </Suspense>
            ) : page === 'Compare' ? (
              <Comparison
                data={recovery}
                pair={pair}
                open={setDetail}
                go={go}
              />
            ) : page === 'Recovery Plan' ? (
              <Plan
                data={recovery}
                pair={pair}
                target={target}
                go={go}
                story={labOptions[linked?.key ?? equivalents[key] ?? key]!}
              />
            ) : page === 'Overview' ? (
              <Overview demo={demo} go={go} open={setDetail} />
            ) : page === 'Resources' ? (
              <Resources
                rows={demo.resources}
                open={setDetail}
                initial={kind}
              />
            ) : page === 'About' ? (
              <About />
            ) : (
              <Suspense fallback={<p>Loading dependency graph…</p>}>
                <Graph rows={demo.resources} initial={target} />
              </Suspense>
            )}
          </div>
        </main>
      </div>
      {selected && (
        <Drawer label="Resource details" close={() => setDetail('')}>
          <Details
            r={selected}
            select={setDetail}
            downstream={[...related(demo.resources, selected.id).downstream]}
          />
          {review && (
            <div className="actions">
              <button onClick={() => go('Resources', '', selected.id)}>
                View resource
              </button>
              <button onClick={() => go('Dependency Graph', '', selected.id)}>
                View graph
              </button>
              <button onClick={() => go('Recovery Plan', '', selected.id)}>
                View plan
              </button>
            </div>
          )}
        </Drawer>
      )}
      {mobile && (
        <Drawer label="StellarRevive" close={() => setMobile(false)}>
          {nav}
          <p>Market · Synthetic demo · Testnet · Offline</p>
          <Notice />
        </Drawer>
      )}
    </div>
  );
}
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <Unavailable /> : this.props.children;
  }
}
function Unavailable() {
  return (
    <main role="alert">
      <h1>Demo unavailable</h1>
      <p>
        Offline synthetic Testnet data could not be loaded. Rebuild the
        dashboard.
      </p>
      <Notice />
    </main>
  );
}
export function App() {
  const data = load();
  const recovery = loadRecovery();
  return data && recovery ? (
    <Boundary>
      <Workspace data={data} recovery={recovery} />
    </Boundary>
  ) : (
    <Unavailable />
  );
}
