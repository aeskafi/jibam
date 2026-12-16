import React, { useCallback, useRef, useState } from 'react';

interface PatternGridProps {
  onComplete: (pattern: number[]) => void;
  disabled?: boolean;
  error?: boolean;
  size?: number;
}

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

export const PatternGrid: React.FC<PatternGridProps> = ({
  onComplete,
  disabled = false,
  error = false,
  size = 240,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [nodes, setNodes] = useState<number[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const nodesRef = useRef<number[]>([]);

  const toViewBoxCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * 240,
      y: ((clientY - rect.top) / rect.height) * 240,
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
    if (!drawing || disabled) return;
    const pt = toViewBoxCoords(e.clientX, e.clientY);
    if (!pt) return;
    setPointerPos(pt);
    const hit = hitTestNode(pt.x, pt.y);
    if (hit !== null) {
      appendNode(hit);
    }
  };

  const finishDraw = () => {
    if (!drawing) return;
    setDrawing(false);
    setPointerPos(null);
    const finalPattern = [...nodesRef.current];
    if (finalPattern.length > 0) {
      onComplete(finalPattern);
    }
    setTimeout(() => {
      nodesRef.current = [];
      setNodes([]);
    }, 280);
  };

  const strokeColor = error ? '#ef4444' : '#337dff';
  const ringFill = error ? 'rgba(239, 68, 68, 0.16)' : 'rgba(51, 125, 255, 0.16)';

  const pathPoints = nodes.map((n) => `${NODE_COORDS[n].x},${NODE_COORDS[n].y}`);
  if (drawing && pointerPos && nodes.length > 0) {
    pathPoints.push(`${pointerPos.x},${pointerPos.y}`);
  }

  return (
    <div className="flex select-none items-center justify-center">
      <svg
        ref={svgRef}
        viewBox="0 0 240 240"
        width={size}
        height={size}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDraw}
        onPointerCancel={finishDraw}
        className={`touch-none rounded-2xl border border-slate-200 bg-slate-50 shadow-inner ${
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-crosshair'
        }`}
      >
        {/* Connecting lines */}
        {pathPoints.length >= 2 && (
          <polyline
            points={pathPoints.join(' ')}
            fill="none"
            stroke={strokeColor}
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        )}

        {/* 3x3 Nodes */}
        {NODE_COORDS.map((coord, idx) => {
          const active = nodes.includes(idx);
          return (
            <g key={idx}>
              <circle
                cx={coord.x}
                cy={coord.y}
                r={active ? 20 : 14}
                fill={active ? ringFill : 'transparent'}
                stroke={active ? strokeColor : '#cbd5e1'}
                strokeWidth={active ? 2.5 : 1.5}
              />
              <circle
                cx={coord.x}
                cy={coord.y}
                r={active ? 7 : 5}
                fill={active ? strokeColor : '#64748b'}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
