import { useState } from 'react';
import {
  UserRound,
  Coins,
  Link2,
  Box,
  Check,
  AlertTriangle,
  Network,
  ArrowUpRight,
} from 'lucide-react';
import { load, status, edges } from '../model';
import { demo as dashboard } from '../entries';

const scenes = [
  ['healthy', 'Healthy', 'Six resources agree with the baseline.'],
  [
    'missing-holder',
    'Disrupted',
    'The missing holder blocks the trustline and Shop.',
  ],
  [
    'different-issuer',
    'Needs review',
    'The issuer changed. Review USD identity before proceeding.',
  ],
] as const;
const nodes = [
  ['account:issuer', 'Issuer', UserRound, 17, 18],
  ['account:holder', 'Holder', UserRound, 50, 18],
  ['account:admin', 'Admin', UserRound, 83, 18],
  ['asset:usd', 'USD', Coins, 17, 52],
  ['trustline:holder:usd', 'Trustline', Link2, 50, 52],
  ['contract:shop', 'Shop', Box, 66.5, 85],
] as const;
export function Market() {
  const [index, set] = useState(0);
  const [key, , caption] = scenes[index]!;
  const demo = load()?.find((d) => d.key === key);
  if (!demo)
    return (
      <p role="alert">
        Market evidence unavailable. Rebuild the local fixtures.
      </p>
    );
  return (
    <section className="market" aria-label="Interactive Market dependency map">
      <div className="map-title">
        <Network size={18} />
        Market <small>Testnet</small>
        <span>Synthetic</span>
      </div>
      <div className="map">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {edges(demo.resources).map(({ source, target, blocked }) => {
            const [, , , x, y] = nodes.find((n) => n[0] === source)!;
            const [, , , u, v] = nodes.find((n) => n[0] === target)!;
            const mid = (y + v) / 2;
            return (
              <g
                key={source + target}
                stroke={blocked ? '#ffba6b' : '#9685ff'}
                fill="none"
              >
                <path
                  vectorEffect="non-scaling-stroke"
                  strokeWidth="1.6"
                  d={
                    y === v
                      ? 'M' + x + ' ' + y + 'H' + u
                      : 'M' + x + ' ' + y + 'V' + mid + 'H' + u + 'V' + v
                  }
                />
                <path
                  vectorEffect="non-scaling-stroke"
                  strokeWidth="1.7"
                  d={
                    y === v
                      ? 'M32 50.5l1.4 1.5-1.4 1.5'
                      : 'M' + (x - 1.1) + ' ' + (y + 13) + 'l1.1 2 1.1-2'
                  }
                />
              </g>
            );
          })}
        </svg>
        {nodes.map(([id, label, Icon, x, y]) => {
          const row = demo.resources.find((r) => r.id === id)!;
          const State = row.attention ? AlertTriangle : Check;
          return (
            <div
              key={id}
              className={'node ' + row.type + (row.attention ? ' warn' : '')}
              style={{ left: x + '%', top: y + '%' }}
            >
              <Icon size={21} />
              <b>{label}</b>
              <small>
                <State size={12} />
                {status(row)}
              </small>
              <span className="sr">
                {row.type}. Prerequisites{' '}
                {row.dependencies.join(', ') || 'none'}
              </span>
            </div>
          );
        })}
      </div>
      <div className="switches">
        {scenes.map(([, name], i) => (
          <button key={name} aria-pressed={i === index} onClick={() => set(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className="caption">
        <span aria-live="polite">{caption}</span>
        <a
          aria-label="Inspect this comparison"
          href={dashboard + '?view=Compare&market=' + key}
        >
          <ArrowUpRight size={18} />
        </a>
      </div>
    </section>
  );
}
