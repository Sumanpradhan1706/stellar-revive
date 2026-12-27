import { useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  UserRound,
  Coins,
  Link2,
  Box,
  CheckCircle2,
  Ban,
  CircleHelp,
  TriangleAlert,
  CircleMinus,
  X,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { nameOf, status, types, words, type Resource } from './model';
export function Icon({ type, size = 18 }: { type: string; size?: number }) {
  const Glyph =
    (
      {
        account: UserRound,
        asset: Coins,
        trustline: Link2,
        contract: Box,
      } as Record<string, typeof Coins>
    )[type] ?? CircleHelp;
  return (
    <span className={'glyph ' + type}>
      <Glyph size={size} />
    </span>
  );
}
export function Badge({ value }: { value: string }) {
  const healthy = value === 'Healthy' || value === 'Complete';
  const Glyph = healthy
    ? CheckCircle2
    : value === 'Missing'
      ? CircleMinus
      : value === 'Blocked'
        ? Ban
        : value === 'Unknown'
          ? CircleHelp
          : TriangleAlert;
  return (
    <span
      className={
        'badge ' +
        (healthy
          ? 'good'
          : value === 'Missing'
            ? 'bad'
            : value === 'Blocked'
              ? 'blocked'
              : value === 'Unknown'
                ? 'unknown'
                : 'attention')
      }
    >
      <Glyph size={14} />
      {value}
    </span>
  );
}
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="select">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {Object.entries(options).map(([id, name]) => (
          <option value={id} key={id}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </label>
  );
}
export function Drawer({
  label,
  children,
  close,
}: {
  label: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="drawer">
        <div className="flex items-center justify-between">
          <strong>{label}</strong>
          <button aria-label="Close panel" className="tool" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Details({
  r,
  select,
  downstream,
}: {
  r: Resource;
  select: (id: string) => void;
  downstream?: string[];
}) {
  const links = (ids: string[]) =>
    ids.length
      ? ids.map((id) => (
          <button key={id} className="jump" onClick={() => select(id)}>
            {id}
            <ChevronRight size={14} />
          </button>
        ))
      : 'None';
  return (
    <section className="details" aria-live="polite">
      <div className="item">
        <Icon type={r.type} />
        <div>
          <h2>{nameOf(r)}</h2>
          <code>{r.id}</code>
        </div>
      </div>
      <Badge value={status(r)} />
      <dl>
        {Object.entries({
          'Resource type': types[r.type],
          Configuration: words(r.configuration),
          Ledger: words(r.ledger),
          Baseline: words(r.previous),
          Current: words(r.current),
          Finding: words(r.reason),
          Prerequisites: links(r.dependencies),
          'Blocked by': links(r.blockedBy),
          ...(downstream
            ? {
                Downstream: links(downstream),
                'Prior TTL expired': r.previousTTLExpired
                  ? 'Yes'
                  : 'Not indicated',
              }
            : {}),
        }).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="advice">
        <strong>{words(r.action)}</strong>
        <p>{r.decision}</p>
      </div>
      <p className="muted">
        Synthetic Testnet evidence · Offline · No transaction execution or
        blockchain writes.{' '}
        {r.type === 'contract'
          ? 'A code match cannot prove initialization, ownership or restored storage.'
          : 'Reads are non-atomic. Unknown evidence does not establish absence.'}
      </p>
    </section>
  );
}
