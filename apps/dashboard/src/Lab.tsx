import { useEffect, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  ChevronRight,
  ChevronLeft,
  Check,
  ShieldAlert,
  FlaskConical,
} from 'lucide-react';
import { type Lab, type Navigate, type Projection, stories } from './recovery';
import { words, status } from './model';
import { Badge, Icon } from './ui';
const phases = [
  'Baseline',
  'Disruption',
  'Assessment',
  'Recovery plan',
  'Synthetic recovery',
  'Fresh inspection',
  'Verification',
];
const captions = [
  'Public synthetic observations before the disruption. A baseline can already have findings.',
  'Compare what was observed before and after the fixture changed.',
  'Strict Core assessment includes incomplete evidence and prerequisite failures.',
  'These are the original advisory decisions, before any synthetic effects.',
  'The fixture rechecks dependencies in order. These are recorded transitions, not proof of the final state.',
  'An independent fixture read checks the environment again after the transitions.',
  'Functional objectives and strict historical differences are evaluated independently.',
];
type Props = { lab: Lab; data: Projection; go: Navigate; guide: () => void };
export default function RecoveryLab({ lab, data, go, guide }: Props) {
  const [phase, move] = useState(0),
    [playing, play] = useState(false);
  const last = phases.length - 1;
  function seek(n: number) {
    play(false);
    move(n);
  }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      move(phase + 1);
      if (phase + 1 === last) play(false);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [playing, phase, last]);
  const [title, description] = stories[lab.key]!;
  const evidence = lab.evidence;
  if (!evidence)
    return (
      <section className="surface review">
        <h2>
          <ShieldAlert />
          Checkpoint rejected
        </h2>
        <p role="alert">
          {description} No recovery plan, simulation or verification result was
          produced.
        </p>
        <div className="actions">
          <button onClick={guide}>Open guided example</button>
        </div>
      </section>
    );
  const { pair, results, counts } = evidence;
  const rows = pair.resources.map((i) => data.rows[i]!);
  const ready = phase === last;
  return (
    <>
      <section className="surface review labhead">
        <div className="spread">
          <div>
            <small>
              <FlaskConical size={15} />
              Synthetic playback · Zero external writes
            </small>
            <h2>{title}</h2>
          </div>
          {lab.key !== 'multi' ? (
            <button className="jump" onClick={guide}>
              Open guided example <ChevronRight size={16} />
            </button>
          ) : (
            <span className="violet">Guided example</span>
          )}
        </div>
        <p>{description}</p>
        <div className="actions">
          <button
            className="primary"
            onClick={() => seek(phase === last ? 0 : phase + 1)}
          >
            {phase === 0
              ? 'Start simulation'
              : ready
                ? 'Return to baseline'
                : 'Next step'}
            <ChevronRight size={16} />
          </button>
          <button disabled={!phase} onClick={() => seek(phase - 1)}>
            <ChevronLeft size={16} />
            Previous step
          </button>
          <button disabled={ready} onClick={() => play(!playing)}>
            {playing ? (
              <>
                <Pause size={15} />
                Pause
              </>
            ) : (
              <>
                <Play size={15} />
                Play
              </>
            )}
          </button>
          <button onClick={() => seek(0)}>
            <RotateCcw size={15} />
            Restart
          </button>
        </div>
      </section>
      <div className="labgrid">
        <section className="surface timeline" aria-label="Simulation timeline">
          <h2>
            Playback <small>{phase + 1} / 7</small>
          </h2>
          <progress value={phase + 1} max={7} aria-label="Stage progress" />
          {phases.map((name, i) => (
            <button
              key={name}
              aria-current={i === phase ? 'step' : undefined}
              onClick={() => seek(i)}
            >
              <span>{i < phase ? <Check size={15} /> : i + 1}</span>
              {name}
            </button>
          ))}
          <p>Stages show recorded evidence. Playback speed is illustrative.</p>
        </section>
        <section className="surface review events">
          <div role="status" aria-live="polite">
            <h2>
              {phases[phase]} {ready ? '· ' + words(evidence.status) : ''}
            </h2>
            <p>{captions[phase]}</p>
            {phase === 0 && (
              <p>
                {pair.baseline.observedAt} ·{' '}
                {pair.baseline.complete ? 'Complete' : 'Incomplete'} ·{' '}
                {pair.baseline.attention} baseline findings
              </p>
            )}
            {phase === 1 && (
              <p>
                {pair.current.observedAt} ·{' '}
                {pair.current.complete ? 'Complete' : 'Incomplete'}
              </p>
            )}
            {phase === 2 && <Badge value={words(pair.status)} />}
            {phase === 4 && (
              <p>
                Only final observations are shown.{' '}
                {lab.key === 'partial'
                  ? 'No issuer grant followed line creation.'
                  : lab.key === 'missing-line' ||
                      lab.key === 'multi' ||
                      lab.key === 'repeat'
                    ? 'A separate synthetic issuer grant followed line creation.'
                    : 'Transitions are shown in dependency order.'}
              </p>
            )}
            {phase === 5 && (
              <p>
                {evidence.observedAt} ·{' '}
                {evidence.complete ? 'Complete' : 'Incomplete'}
              </p>
            )}
            {ready && (
              <>
                <div className="tally">
                  {[
                    [counts.satisfied + '/' + counts.total, 'Objectives met'],
                    [counts.total - counts.satisfied, 'Remaining'],
                    [counts.failed, 'Failed'],
                    [counts.blocked, 'Blocked'],
                    [counts.review, 'Review'],
                  ].map(([v, k]) => (
                    <div key={k}>
                      <strong>{v}</strong>
                      {k}
                    </div>
                  ))}
                </div>
                <p>
                  Simulation · <strong>{words(lab.simulation)}</strong> <br />
                  Strict assessment ·{' '}
                  <strong>{words(evidence.strictStatus)}</strong>
                </p>
                {counts.satisfied === counts.total &&
                  evidence.strictStatus !== 'healthy' && (
                    <p className="residual">
                      All objectives met. Historical differences remain.
                      Existence does not restore past balances or sequence
                      numbers.
                    </p>
                  )}
                {lab.key === 'false-success' && (
                  <p className="residual">
                    The simulated holder step claimed success. Fresh evidence
                    rejects that claim.
                  </p>
                )}
              </>
            )}
          </div>
          {results.map((item, i) => {
            const r = rows[i]!,
              post = data.rows[item.post]!,
              t = item.transition;
            const lines = [
              words(r.previous),
              words(r.previous) + ' → ' + words(r.current),
              words(r.reason),
              r.decision,
              words(t.action),
              words(post.current),
              'Goal: ' +
                words(item.objective) +
                ' · Finding: ' +
                words(post.reason),
            ];
            const blocked = ready
              ? item.blockedBy
              : phase === 4
                ? t.blockedBy
                : phase >= 2 && phase < 4
                  ? r.blockedBy
                  : [];
            return (
              <div
                className="event"
                key={phase + item.id}
                data-outcome={
                  ready ? item.result : phase === 4 ? t.outcome : undefined
                }
              >
                <Icon type={r.type} />
                <div>
                  <b>{item.id}</b>
                  <p>{lines[phase]}</p>
                  {blocked.length > 0 && <p>Blocked by {blocked.join(', ')}</p>}
                  {ready && (
                    <>
                      <p>
                        Strict · {status(post)}{' '}
                        {item.newFinding ? '· New finding' : ''}
                      </p>
                      {item.review && (
                        <details>
                          <summary>Review finding</summary>
                          <p>
                            Fresh evidence · {words(post.current)}. Ledger ·{' '}
                            {words(post.ledger)}. Configuration ·{' '}
                            {words(post.configuration)}.
                          </p>
                          <p>{post.decision}</p>
                          <p>
                            Original · {words(r.reason)}. Transition ·{' '}
                            {words(t.outcome)}.
                          </p>
                        </details>
                      )}
                    </>
                  )}
                </div>
                {phase >= 2 && (
                  <strong className="result">
                    {
                      [
                        null,
                        null,
                        status(r),
                        words(r.action),
                        words(t.outcome),
                        words(post.ledger),
                        words(item.result),
                      ][phase]
                    }
                  </strong>
                )}
              </div>
            );
          })}
          <div className="actions">
            <button onClick={() => go('Compare')}>Compare disruption</button>
            <button onClick={() => go('Recovery Plan')}>Original plan</button>
          </div>
        </section>
      </div>
      <p className="muted">
        Synthetic Testnet observations are non-atomic. Provenance is
        unauthenticated and submission history unchecked. Verify identities and
        trustline authorization separately. Code matches cannot prove
        initialization, ownership or restored storage.
      </p>
    </>
  );
}
