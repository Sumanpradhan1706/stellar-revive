import { useEffect, useState, useRef } from 'react';
import {
  ArrowUpRight,
  ArrowRight,
  Menu,
  X,
  Play,
  Terminal,
  Orbit,
  GitFork,
  ShieldCheck,
  BookOpen,
  Braces,
  ScanLine,
  GitCompareArrows,
  Network,
  ListChecks,
  FlaskConical,
} from 'lucide-react';
import { Market } from './Market';
import { Docs, Start, repo } from './Guides';

const routes = [
  'Home',
  'How it works',
  'Documentation',
  'Getting started',
] as const;
const slugs = ['home', 'how', 'docs', 'start'];
const demo = '../index.html';
const stages = [
  [
    Braces,
    'Define',
    'Describe the accounts, asset, trustline and contract in a version 1 YAML blueprint.',
  ],
  [
    ScanLine,
    'Capture',
    'Record validated observations in a checkpoint. Separate reads can span several ledgers.',
  ],
  [
    GitCompareArrows,
    'Detect',
    'Compare configuration and ledger evidence separately. A missing account alone cannot establish a Testnet reset.',
  ],
  [
    Network,
    'Analyze',
    'Trace the missing holder through the USD trustline to Shop. Core keeps unavailable evidence distinct from absence.',
  ],
  [
    ListChecks,
    'Plan',
    'Read the advisory plan in prerequisite order. No step grants permission to submit a transaction.',
  ],
  [
    FlaskConical,
    'Verify',
    'Compare fresh evidence with objectives. All six can pass while balances and sequence numbers still differ.',
  ],
] as const;
const tour = [
  [
    'Overview',
    'Start with the six resources in Market. Check the observation time and evidence completeness.',
    'healthy',
  ],
  [
    'Dependency Graph',
    'Follow the missing holder to the trustline and then to Shop. Try the keyboard list for the same dependencies.',
    'missing-holder',
  ],
  [
    'Compare',
    'Inspect the issuer conflict. The same asset code with a different issuer identifies a different asset.',
    'different-issuer',
  ],
  [
    'Recovery Plan',
    'Expand the blocked steps. Check the prerequisites before reviewing any downstream resource.',
    'blocked',
  ],
  [
    'Recovery Lab',
    'Step through the multi-resource disruption. Compare simulated effects with fresh inspection and the strict verdict.',
    'healthy',
  ],
] as const;
function Walkthrough() {
  const [step, set] = useState(0);
  const [loaded, activate] = useState(false);
  const [title, copy, market] = tour[step]!;
  const href =
    demo + '?view=' + encodeURIComponent(title) + '&market=' + market;
  return (
    <>
      <section id="how" tabIndex={-1} className="band">
        <div className="label">01 / How it works</div>
        <h2>
          One missing account can reach
          <br /> all the way to checkout.
        </h2>
        <p>
          In Market, the holder needs a trustline to the issuer’s USD. Shop
          depends on that line and an administrator. A line can exist without
          authorization. Contract code can exist without an instance.
        </p>
        <ol className="stages">
          {stages.map(([Icon, name, description], i) => (
            <li key={name}>
              <div>
                <Icon />0{i + 1}
              </div>
              <h3>{name}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="band">
        <div className="label">02 / Interactive tour</div>
        <h2>Follow the evidence.</h2>
        <div className="choices">
          {tour.map(([t], i) => (
            <button key={t} aria-pressed={step === i} onClick={() => set(i)}>
              {t}
            </button>
          ))}
        </div>
        <div className="tourline">
          <p aria-live="polite">{copy}</p>
          <a className="secondary" href={href}>
            Open {title}
            <ArrowUpRight size={16} />
          </a>
        </div>
        {loaded ? (
          <iframe
            key={href}
            title={'Interactive synthetic ' + title}
            src={href}
          />
        ) : (
          <button className="primary" onClick={() => activate(true)}>
            <Play size={16} />
            Load interactive preview
          </button>
        )}
      </section>
      <section className="end">
        <Orbit />
        <h2>Try the full recovery loop.</h2>
        <a
          className="primary"
          href="../index.html?view=Recovery%20Lab&lab=multi"
        >
          Open Recovery Lab
          <ArrowRight size={17} />
        </a>
      </section>
    </>
  );
}
function Home() {
  return (
    <>
      <div className="hero">
        <div>
          <div className="label">
            <span className="signal" /> Open-source developer toolkit
          </div>
          <h1>
            Bring your Stellar <br />
            Testnet environment <br />
            <em>back to life.</em>
          </h1>
          <p>
            Capture checkpoints, trace missing resources and verify recovery
            plans against fresh evidence.
          </p>
          <div className="actions">
            <a className="primary" href={demo}>
              <Play size={16} fill="currentColor" />
              Launch interactive demo
            </a>
            <a className="secondary" href="#start">
              <Terminal size={18} />
              Get started
            </a>
          </div>
          <p className="note">
            <ShieldCheck size={17} />
            Synthetic demo · Offline · No wallet required
          </p>
          <a className="source" href={repo}>
            <GitFork size={16} />
            View on GitHub
            <ArrowUpRight size={15} />
          </a>
        </div>
        <Market />
      </div>
      <Walkthrough />
    </>
  );
}
function current() {
  if (window.location.hash === '#local') return 4;
  if (window.location.hash === '#content') return 0;
  return slugs.indexOf(window.location.hash.slice(1) || 'home');
}
export function Site() {
  const [page, setPage] = useState(current);
  const [open, show] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  useEffect(() => {
    function move() {
      setPage(current());
      show(false);
    }
    window.addEventListener('hashchange', move);
    return () => window.removeEventListener('hashchange', move);
  }, []);
  useEffect(() => {
    document.title =
      (page === 4 ? 'Run locally' : (routes[page] ?? 'Page unavailable')) +
      ' · StellarRevive | Stellar Testnet toolkit';
    const initial = first.current;
    first.current = false;
    const anchor = page === 4 ? 'local' : page === 1 ? 'how' : null;
    if (initial && !anchor) return;
    const focus = anchor ? document.getElementById(anchor) : main.current;
    focus?.focus({ preventScroll: true });
    if (anchor) focus?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [page]);
  const links = routes.map((r, i) => (
    <a
      key={r}
      href={'#' + slugs[i]}
      aria-current={(page === 4 ? 3 : page) === i ? 'page' : undefined}
      onClick={() => {
        show(false);
        if (i === page)
          (i === 1 ? document.getElementById('how') : main.current)?.focus();
      }}
    >
      {r}
    </a>
  ));
  const brand = (
    <a className="brand" href="#home" onClick={() => show(false)}>
      <img src="../mark.svg" width="34" height="34" alt="" />
      StellarRevive
    </a>
  );
  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to content
      </a>
      <header
        onKeyDown={(e) => {
          if (open && e.key === 'Escape') {
            show(false);
            menu.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) show(false);
        }}
      >
        <div className="wrap bar">
          {brand}
          <button
            ref={menu}
            className="hamburger"
            aria-label="Navigation menu"
            aria-expanded={open}
            aria-controls="links"
            onClick={() => show(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
          <nav aria-label="Primary" id="links" className={open ? 'open' : ''}>
            {links}
            <a href={repo}>
              GitHub
              <ArrowUpRight size={15} />
            </a>
          </nav>
          <a className="primary" href={demo}>
            Launch demo
            <ArrowUpRight size={16} />
          </a>
        </div>
      </header>
      <main id="content" ref={main} className="wrap" tabIndex={-1}>
        {page === -1 ? (
          <section className="band">
            <h1>Page unavailable</h1>
            <a href="#home">Return home</a>
          </section>
        ) : page === 2 ? (
          <Docs />
        ) : page === 3 || page === 4 ? (
          <Start />
        ) : (
          <Home />
        )}
      </main>
      <footer>
        <div className="wrap">
          <div>
            {brand}
            <p>
              Independent open-source toolkit. No affiliation with or
              endorsement by the Stellar Development Foundation.
            </p>
          </div>
          <div>
            <b>Product</b>
            <a href={demo}>Dashboard</a>
            <a href="../index.html?view=Recovery%20Lab">Recovery Lab</a>
            <a href="#start">Getting started</a>
          </div>
          <div>
            <b>
              <BookOpen size={16} /> Guides
            </b>
            <a href="#docs">Documentation</a>
            <a href="#how">How it works</a>
            <a href={repo + '/blob/main/SECURITY.md'}>Security</a>
          </div>
          <div>
            <b>Open source</b>
            <a href={repo}>GitHub</a>
            <a href={repo + '/issues'}>Issues</a>
            <a href={repo + '/blob/main/LICENSE'}>Apache-2.0</a>
          </div>
        </div>
      </footer>
    </>
  );
}
