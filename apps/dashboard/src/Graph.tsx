import { useState, useEffect, useRef } from 'react';
import {
  ReactFlow,
  Background,
  Handle,
  Position,
  MarkerType,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import {
  Maximize,
  RotateCcw,
  Plus,
  Minus,
  Network,
  List,
  ArrowRight,
} from 'lucide-react';
import { layout, edges, related, type Resource, status, nameOf } from './model';
import { Badge, Details, Icon } from './ui';

function Tile({
  data,
}: {
  data: { r: Resource; vertical: boolean; pick: (id: string) => void };
}) {
  const { r, pick } = data;
  return (
    <>
      <Handle
        type="target"
        position={data.vertical ? Position.Top : Position.Left}
      />
      <button className="tile" onClick={() => pick(r.id)}>
        <span className="item">
          <Icon type={r.type} />
          {nameOf(r)}
        </span>
        <Badge value={status(r)} />
      </button>
      <Handle
        type="source"
        position={data.vertical ? Position.Bottom : Position.Right}
      />
    </>
  );
}
const nodeTypes = { resource: Tile };
export function Graph({
  rows,
  initial = '',
}: {
  rows: Resource[];
  initial?: string;
}) {
  const [selected, setSelected] = useState(initial),
    [list, setList] = useState(false),
    [flow, setFlow] = useState<ReactFlowInstance>();
  const [vertical, setVertical] = useState(() => window.innerWidth <= 710);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pane.current) return;
    const observer = new ResizeObserver(([entry]) => {
      setVertical(entry!.contentRect.width < 680);
      if (flow) void flow.fitView({ padding: '5%', maxZoom: 1.16 });
    });
    observer.observe(pane.current);
    return () => observer.disconnect();
  }, [flow, list]);
  const active = rows.find((r) => r.id === selected);
  const { upstream, downstream } = related(rows, selected);
  const role = (id: string) =>
    id === selected
      ? 'Selected'
      : active?.blockedBy.includes(id)
        ? 'Blocker'
        : upstream.includes(id)
          ? 'Prerequisite'
          : downstream.has(id)
            ? 'Downstream'
            : '';
  const nodes = layout(rows).map(({ r, x, y }) => ({
    id: r.id,
    type: 'resource',
    position: vertical
      ? { x: 140 + y * 202, y: x * 166 }
      : { x: x * 239, y: 160 + y * 203 },
    data: { r, vertical, pick: setSelected },
    className: role(r.id),
  }));
  const links = edges(rows).map((edge) => {
    const highlighted =
      selected &&
      (edge.target === selected ||
        edge.source === selected ||
        downstream.has(edge.source));
    const color = edge.blocked
      ? '#ffb461'
      : highlighted
        ? '#ad9aff'
        : '#777fb4';
    return {
      ...edge,
      id: edge.source + '>' + edge.target,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: {
        stroke: color,
        strokeWidth: highlighted ? 3 : 2,
        strokeDasharray: edge.blocked ? '6 4' : '',
      },
    };
  });
  return (
    <section className="surface graph">
      <header>
        <h2>
          {rows.length} resources · {links.length} links
        </h2>
        <div className="toggle">
          {[false, true].map((l) => (
            <button
              key={String(l)}
              aria-pressed={list === l}
              onClick={() => setList(l)}
            >
              {l ? <List size={16} /> : <Network size={16} />}
              {l ? 'List' : 'Graph'}
            </button>
          ))}
        </div>
      </header>
      {list ? (
        <div className="adjacency">
          {rows.map((r) => (
            <div key={r.id} className={role(r.id)}>
              <button
                aria-pressed={selected === r.id}
                onClick={() => setSelected(r.id)}
                className="item"
              >
                <Icon type={r.type} />
                {r.id}
              </button>
              <span>{role(r.id)}</span>
              <Badge value={status(r)} />
              <span>Requires {r.dependencies.join(', ') || 'nothing'}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="canvas" ref={pane}>
          <ReactFlow
            key={String(vertical)}
            nodes={nodes}
            edges={links}
            nodeTypes={nodeTypes}
            onInit={setFlow}
            nodesConnectable={false}
            nodesDraggable={false}
            elementsSelectable={false}
            edgesFocusable={false}
            nodesFocusable={false}
            deleteKeyCode={null}
            minZoom={0.2}
            maxZoom={2}
            fitView
            fitViewOptions={{ padding: '5%', maxZoom: 1.16 }}
          >
            <Background color="#394058" gap={19} />
          </ReactFlow>
          <div className="tools">
            {(
              [
                ['Zoom in', Plus, () => flow?.zoomIn()],
                ['Zoom out', Minus, () => flow?.zoomOut()],
                [
                  'Fit to view',
                  Maximize,
                  () => flow?.fitView({ padding: '5%' }),
                ],
                [
                  'Reset layout',
                  RotateCcw,
                  () => {
                    setSelected('');
                    void flow?.fitView({ padding: '5%', maxZoom: 1.16 });
                  },
                ],
              ] as const
            ).map(([title, Glyph, act]) => (
              <button
                className="tool"
                key={title}
                title={title}
                aria-label={title}
                onClick={act}
              >
                <Glyph size={17} />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="legend">
        <span>
          <ArrowRight size={16} />
          Prerequisite to dependent
        </span>
        {['Selected', 'Prerequisite', 'Downstream', 'Blocker'].map((t) => (
          <span key={t}>
            <i className={t} />
            {t}
          </span>
        ))}
      </div>
      {active ? (
        <div className="selection">
          <header>
            <h2>Selected resource</h2>
            <button className="jump" onClick={() => setSelected('')}>
              Clear selection
            </button>
          </header>
          <Details r={active} select={setSelected} />
        </div>
      ) : (
        <p className="hint">
          Select a resource to inspect its prerequisites, downstream impact and
          blockers. Use List for keyboard navigation.
        </p>
      )}
    </section>
  );
}
