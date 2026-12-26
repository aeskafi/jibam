import React, { useCallback, useEffect, useRef, useState } from 'react';

interface PatternGridProps {
  onComplete: (pattern: number[]) => void;
  disabled?: boolean;
  error?: boolean;
  success?: boolean;
  size?: number;
  minNodes?: number;
  showCounter?: boolean;
  showArrows?: boolean;
}

const VIEWBOX_SIZE = 240;

const NODE_COORDS: Array<{ x: number; y: number }> = [
  { x: 45, y: 45 },
  { x: 120, y: 45 },
  { x: 195, y: 45 },
  { x: 45, y: 120 },
  { x: 120, y: 120 },
  { x: 195, y: 120 },
  { x: 45, y: 195 },
  { x: 120, y: 195 },
  { x: 195, y: 195 },
];

// If jumping directly across a midpoint node (e.g. 0 -> 2 crosses 1), auto-include the midpoint
function getSkippedMiddleNode(a: number, b: number): number | null {
  const ax = a % 3;
  const ay = Math.floor(a / 3);
  const bx = b % 3;
  const by = Math.floor(b / 3);
  if ((ax + bx) % 2 === 0 && (ay + by) % 2 === 0) {
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const mid = my * 3 + mx;
    if (mid !== a && mid !== b) return mid;
  }
  return null;
}

interface SegmentArrowProps {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  opacity?: number;
}

const SegmentArrow: React.FC<SegmentArrowProps> = ({
  x1,
  y1,
  x2,
  y2,
  color,
  opacity = 1,
}) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 28) return null;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

  return (
    <g
      transform={`translate(${mx} ${my}) rotate(${angle})`}
      opacity={opacity}
      className="pointer-events-none"
    >
      <circle r={8.5} fill={color} stroke="rgba(255,255,255,0.9)" strokeWidth={1.6} />
      <path
        d="M -2.6 -3.8 L 2.8 0 L -2.6 3.8"
        fill="none"
        stroke="#ffffff"
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
};

export const PatternGrid: React.FC<PatternGridProps> = ({
  onComplete,
  disabled = false,
  error = false,
  success = false,
  size = 240,
  minNodes = 4,
  showCounter = true,
  showArrows = true,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nodesRef = useRef<number[]>([]);

  const [nodes, setNodes] = useState<number[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const [hoveredNode, setHoveredNode] = useState<number | null>(null);

  const cancelClearTimer = useCallback(() => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelClearTimer(), [cancelClearTimer]);

  // Keep the drawn pattern briefly visible during error/success feedback, then clear cleanly
  useEffect(() => {
    if ((error || success) && !drawing && nodesRef.current.length > 0) {
      cancelClearTimer();
      clearTimerRef.current = setTimeout(() => {
        nodesRef.current = [];
        setNodes([]);
      }, 650);
    }
  }, [error, success, drawing, cancelClearTimer]);

  const toViewBoxCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * VIEWBOX_SIZE,
      y: ((clientY - rect.top) / rect.height) * VIEWBOX_SIZE,
    };
  }, []);

  const hitTestNode = useCallback((x: number, y: number): number | null => {
    for (let i = 0; i < NODE_COORDS.length; i++) {
      const dx = x - NODE_COORDS[i].x;
      const dy = y - NODE_COORDS[i].y;
      if (Math.hypot(dx, dy) <= 24) {
        return i;
      }
    }
    return null;
  }, []);

  const appendNode = useCallback((idx: number) => {
    const cur = nodesRef.current;
    if (cur.includes(idx)) return;
    const next = [...cur];
    if (next.length > 0) {
      const mid = getSkippedMiddleNode(next[next.length - 1], idx);
      if (mid !== null && !next.includes(mid)) {
        next.push(mid);
      }
    }
    next.push(idx);
    nodesRef.current = next;
    setNodes(next);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    cancelClearTimer();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toViewBoxCoords(e.clientX, e.clientY);
    if (!pt) return;
    nodesRef.current = [];
    setNodes([]);
    setDrawing(true);
    setPointerPos(pt);
    const hit = hitTestNode(pt.x, pt.y);
    if (hit !== null) {
      appendNode(hit);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toViewBoxCoords(e.clientX, e.clientY);
    if (!pt) return;
    const hit = hitTestNode(pt.x, pt.y);
    setHoveredNode(hit);
    if (!drawing || disabled) return;
    setPointerPos(pt);
    if (hit !== null) {
      appendNode(hit);
    }
  };

  const handlePointerLeave = () => {
    if (!drawing) {
      setHoveredNode(null);
    }
  };

  const finishDraw = () => {
    if (!drawing) return;
    setDrawing(false);
    setPointerPos(null);
    setHoveredNode(null);
    const finalPattern = [...nodesRef.current];
    if (finalPattern.length > 0) {
      onComplete(finalPattern);
    }
    cancelClearTimer();
    clearTimerRef.current = setTimeout(() => {
      nodesRef.current = [];
      setNodes([]);
    }, finalPattern.length < minNodes ? 520 : 420);
  };

  const state: 'idle' | 'error' | 'success' = error ? 'error' : success ? 'success' : 'idle';
  const strokeColor =
    state === 'error' ? '#ef4444' : state === 'success' ? '#10b981' : '#3b82f6';
  const glowColor =
    state === 'error'
      ? 'rgba(239, 68, 68, 0.22)'
      : state === 'success'
      ? 'rgba(16, 185, 129, 0.24)'
      : 'rgba(59, 130, 246, 0.22)';
  const ringFill =
    state === 'error'
      ? 'rgba(239, 68, 68, 0.14)'
      : state === 'success'
      ? 'rgba(16, 185, 129, 0.15)'
      : 'rgba(59, 130, 246, 0.14)';

  const containerBorder =
    state === 'error'
      ? 'border-rose-300 ring-4 ring-rose-500/10 dark:border-rose-500/60'
      : state === 'success'
      ? 'border-emerald-300 ring-4 ring-emerald-500/10 dark:border-emerald-500/60'
      : drawing
      ? 'border-brand-300 ring-4 ring-brand-500/10 dark:border-brand-500/50'
      : 'border-slate-200 dark:border-slate-700/80';

  const pathPoints = nodes.map((n) => `${NODE_COORDS[n].x},${NODE_COORDS[n].y}`);
  if (drawing && pointerPos && nodes.length > 0) {
    pathPoints.push(`${pointerPos.x},${pointerPos.y}`);
  }

  const lastNodeIdx = nodes.length > 0 ? nodes[nodes.length - 1] : null;
  const firstNodeIdx = nodes.length > 0 ? nodes[0] : null;

  return (
    <div className="flex flex-col items-center gap-2.5 select-none">
      <div
        className={`relative rounded-3xl border bg-gradient-to-b from-slate-50 to-slate-100/80 p-1.5 shadow-inner transition-all duration-200 dark:from-[#181a20] dark:to-[#121318] ${containerBorder} ${
          state === 'error' ? 'jibam-pattern-shake' : ''
        }`}
      >
        <svg
          ref={svgRef}
          role="application"
          aria-label="Pattern lock grid"
          viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
          width={size}
          height={size}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDraw}
          onPointerCancel={finishDraw}
          onPointerLeave={handlePointerLeave}
          className={`touch-none rounded-2xl ${
            disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
          }`}
        >
          {/* Soft ambient glow path behind active segments */}
          {pathPoints.length >= 2 && (
            <polyline
              points={pathPoints.join(' ')}
              fill="none"
              stroke={glowColor}
              strokeWidth="14"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Crisp main path */}
          {pathPoints.length >= 2 && (
            <polyline
              points={pathPoints.join(' ')}
              fill="none"
              stroke={strokeColor}
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.95"
            />
          )}

          {/* Trailing live directional arrow while dragging */}
          {showArrows && drawing && pointerPos && lastNodeIdx !== null && (
            <SegmentArrow
              x1={NODE_COORDS[lastNodeIdx].x}
              y1={NODE_COORDS[lastNodeIdx].y}
              x2={pointerPos.x}
              y2={pointerPos.y}
              color={strokeColor}
              opacity={0.72}
            />
          )}

          {/* Directional chevron arrow badges on every completed segment */}
          {showArrows &&
            nodes.slice(0, -1).map((fromIdx, i) => {
              const toIdx = nodes[i + 1];
              return (
                <SegmentArrow
                  key={`${fromIdx}-${toIdx}`}
                  x1={NODE_COORDS[fromIdx].x}
                  y1={NODE_COORDS[fromIdx].y}
                  x2={NODE_COORDS[toIdx].x}
                  y2={NODE_COORDS[toIdx].y}
                  color={strokeColor}
                />
              );
            })}

          {/* 3x3 Nodes */}
          {NODE_COORDS.map((coord, idx) => {
            const active = nodes.includes(idx);
            const isStart = idx === firstNodeIdx;
            const isLatest = idx === lastNodeIdx && drawing;
            const isHovered = !disabled && !active && hoveredNode === idx;

            return (
              <g key={idx}>
                {/* Subtle pulse halo on the current endpoint while dragging */}
                {isLatest && (
                  <circle
                    cx={coord.x}
                    cy={coord.y}
                    r={22}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={2}
                    className="jibam-pattern-pulse"
                  />
                )}

                {/* Subtle outer ring marker on the starting node */}
                {isStart && nodes.length >= 2 && (
                  <circle
                    cx={coord.x}
                    cy={coord.y}
                    r={23}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={1.25}
                    strokeDasharray="3 3"
                    opacity={0.65}
                  />
                )}

                {/* Node halo & border */}
                <circle
                  cx={coord.x}
                  cy={coord.y}
                  r={active ? 19 : isHovered ? 16 : 13.5}
                  fill={
                    active
                      ? ringFill
                      : isHovered
                      ? 'rgba(148, 163, 184, 0.14)'
                      : 'transparent'
                  }
                  stroke={
                    active
                      ? strokeColor
                      : isHovered
                      ? '#94a3b8'
                      : 'rgba(148, 163, 184, 0.48)'
                  }
                  strokeWidth={active ? 2.25 : 1.5}
                  style={{ transition: 'r 120ms ease, stroke 120ms ease, fill 120ms ease' }}
                />

                {/* Center dot */}
                <circle
                  cx={coord.x}
                  cy={coord.y}
                  r={active ? 6.5 : isHovered ? 5.5 : 4.5}
                  fill={active ? strokeColor : isHovered ? '#64748b' : '#94a3b8'}
                  style={{ transition: 'r 120ms ease, fill 120ms ease' }}
                />

                {/* Subtle white inner specular dot on active nodes */}
                {active && (
                  <circle
                    cx={coord.x - 1.5}
                    cy={coord.y - 1.5}
                    r={1.6}
                    fill="#ffffff"
                    opacity={0.75}
                    className="pointer-events-none"
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Minimal live node-count indicator pill */}
      {showCounter && (
        <div
          dir="ltr"
          className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-opacity duration-200 ${
            nodes.length > 0 ? 'opacity-100' : 'opacity-60'
          } ${
            state === 'error'
              ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
              : state === 'success'
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
              : 'bg-slate-100 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400'
          }`}
        >
          <span className="flex items-center gap-1">
            {Array.from({ length: minNodes }).map((_, i) => (
              <span
                key={i}
                className={`h-1.5 w-1.5 rounded-full transition-all duration-150 ${
                  i < nodes.length
                    ? state === 'error'
                      ? 'scale-110 bg-rose-500'
                      : state === 'success'
                      ? 'scale-110 bg-emerald-500'
                      : 'scale-110 bg-brand-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              />
            ))}
          </span>
          <span className="tabular-nums">
            {nodes.length}/{minNodes}+
          </span>
        </div>
      )}
    </div>
  );
};
