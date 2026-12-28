import { useState } from 'react';
import { demo } from '../entries';
import { Copy, ArrowUpRight, ArrowRight } from 'lucide-react';
export const repo = 'https://github.com/Sumanpradhan1706/stellar-revive';
const guides = [
  [
    'Orientation',
    'Project overview|README.md',
    'Architecture|docs/ARCHITECTURE.md',
    'Blueprint format|docs/BLUEPRINT_REFERENCE.md',
    'Resource dependency planning|docs/RESOURCE_PLANNER.md',
  ],
  [
    'Evidence',
    'Environment inspection|docs/RESOURCE_INSPECTION.md',
    'Checkpoints and drift detection|docs/ENVIRONMENT_RECOVERY.md',
    'Assets and authorization|docs/ASSETS_AND_TRUSTLINES.md',
    'Contract inspection|docs/CONTRACT_INSPECTION.md',
  ],
  [
    'Recovery',
    'Recovery planning|docs/ENVIRONMENT_RECOVERY.md',
    'Recovery lifecycle|docs/RECOVERY_LIFECYCLE.md',
    'CI integration|docs/CI_INTEGRATION.md',
    'Dashboard usage|docs/DASHBOARD.md',
  ],
  [
    'Operations',
    'Security restrictions|SECURITY.md',
    'Known limitations|docs/PROJECT_STATUS.md',
    'Verification|docs/VERIFICATION.md',
    'Troubleshooting CI|docs/CI_INTEGRATION.md',
  ],
] as const;
export function Docs() {
  return (
    <section className="guide">
      <div className="label">Developer library</div>
      <h1>Documentation</h1>
      <p>
        Read the source guides on GitHub. These links require a connection.
        Start with the <a href="#start">offline walkthrough</a> to explore
        without credentials.
      </p>
      <div className="guides">
        {guides.map(([name, ...items]) => (
          <section key={name}>
            <h2>{name}</h2>
            {items.map((item) => {
              const [text, path] = item.split('|');
              return (
                <a key={text} href={repo + '/blob/main/' + path}>
                  {text}
                  <ArrowUpRight size={16} />
                </a>
              );
            })}
          </section>
        ))}
      </div>
      <section className="band">
        <div className="label">Open source / Apache-2.0</div>
        <h2>Help improve StellarRevive.</h2>
        <p>
          Reproduce a scenario, explain what you expected and share sanitized
          evidence. Discuss architectural changes before coding. Keep keys and
          private files out of issues. Follow the security policy for
          vulnerabilities.
        </p>
        <div className="actions">
          {Object.entries({
            'Contribution guide': 'CONTRIBUTING.md',
            Roadmap: 'ROADMAP.md',
            'Security policy': 'SECURITY.md',
            License: 'LICENSE',
          }).map(([label, path]) => (
            <a
              key={label}
              className="secondary"
              href={repo + '/blob/main/' + path}
            >
              {label}
              <ArrowUpRight size={16} />
            </a>
          ))}
        </div>
      </section>
    </section>
  );
}
const commands = [
  [
    'Clone and install · Network required',
    'git clone ' +
      repo +
      '.git\ncd stellar-revive\npnpm install --frozen-lockfile',
  ],
  [
    'Build and validate locally',
    'pnpm build\nnode apps/cli/dist/index.js validate examples/minimal/revive.yaml',
  ],
  [
    'Explore offline evidence',
    'node examples/recovery/demo.mjs\nnode examples/ci/demo.mjs\nnode examples/recovery-lifecycle/demo.mjs multi',
  ],
  ['Website and demo · Development', 'pnpm web'],
  [
    'Dashboard only · Development',
    'pnpm --filter @stellar-revive/dashboard dev',
  ],
  ['Static preview · Local', 'pnpm web:build\npnpm web:preview'],
] as const;
function Command({ title, code }: { title: string; code: string }) {
  const [message, set] = useState('');
  return (
    <section className="command">
      <div>
        <h3>{title}</h3>
        <button
          aria-label={'Copy ' + title}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              set('Copied');
            } catch {
              set('Copy unavailable. Select the commands manually.');
            }
          }}
        >
          <Copy size={16} />
          Copy
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
      <span role="status">{message}</span>
    </section>
  );
}
const paths = [
  [
    'Healthy environment',
    'Overview',
    'market=healthy',
    'Check the six resources against the baseline.',
  ],
  [
    'Missing account',
    'Compare',
    'market=missing-holder',
    'Trace the missing holder to the blocked trustline and Shop.',
  ],
  [
    'Multi-resource disruption',
    'Recovery Lab',
    'lab=multi',
    'Start the simulation and step through the ordered interventions.',
  ],
  [
    'Failed prerequisite',
    'Recovery Lab',
    'lab=failed-prerequisite',
    'Find the downstream objectives that stay blocked.',
  ],
  [
    'False success',
    'Recovery Lab',
    'lab=false-success',
    'Compare the reported effect with fresh evidence.',
  ],
  [
    'Recovery verification',
    'Recovery Lab',
    'lab=repeat',
    'Advance to Verification. Six objectives pass, yet four resources still require review.',
  ],
] as const;
export function Start() {
  return (
    <section className="guide">
      <div className="label">Quick start</div>
      <h1>Getting started</h1>
      <p>
        Explore in your browser or <a href="#local">run locally</a>. Neither
        path needs a wallet, funding or secret keys.
      </p>
      <h2>01 / Explore the demo</h2>
      <p>
        Offline synthetic Testnet observations. No transactions. The lab starts
        paused.
      </p>
      <div className="paths">
        {paths.map(([name, view, scenario, copy]) => (
          <a
            key={name}
            href={demo + '?view=' + encodeURIComponent(view) + '&' + scenario}
          >
            <b>{name}</b>
            <span>{copy}</span>
            <ArrowRight size={17} />
          </a>
        ))}
      </div>
      <h2 id="local" tabIndex={-1}>
        02 / Run locally
      </h2>
      <p>
        Use Git, Node.js 24 (24.15.0 or newer within 24.x) and pnpm 10.34.10.
        Run these commands in Windows PowerShell or a macOS/Linux terminal.
        Start from an empty parent directory. Dependency downloads require
        registry access.
      </p>
      <p>
        After installation, run from the repository root. For each server, open
        the printed loopback URL and stop it with Ctrl+C before the next
        command. If the dashboard reports unavailable evidence, rebuild with the
        pinned dependencies. Never bypass the integrity checks.
      </p>
      {commands.map(([title, code]) => (
        <Command key={title} title={title} code={code} />
      ))}
    </section>
  );
}
