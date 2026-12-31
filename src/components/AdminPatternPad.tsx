import React, { useCallback, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';

interface AdminPatternPadProps {
  mode: 'unlock' | 'setup';
  minDots?: number;
  disabled?: boolean;
  errorText?: string | null;
  onComplete: (pattern: number[]) => void;
  onFirstPatternDrawn?: (pattern: number[]) => void;
}

const DOT_COORDS: Array<{ id: number; x: number; y: number }> = [
  { id: 0, x: 50, y: 50 },
  { id: 1, x: 140, y: 50 },
  { id: 2, x: 230, y: 50 },
  { id: 3, x: 50, y: 140 },
  { id: 4, x: 140, y: 140 },
  { id: 5, x: 230, y: 140 },
  { id: 6, x: 50, y: 230 },
  { id: 7, x: 140, y: 230 },
  { id: 8, x: 230, y: 230 },
];

const HIT_RADIUS = 34;

/**
 * Tactile 3x3 Android-style pattern lock pad built with Pointer Events + SVG.
 * Works identically inside Android APK WebViews, mobile browsers, and desktop mice.
 */
export const AdminPatternPad: React.FC<AdminPatternPadProps> = ({
  mode,
  minDots = 5,
  disabled = false,
  errorText = null,
  onComplete,
  onFirstPatternDrawn,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const selectedRef = useRef<number[]>([]);

  const toSvgPoint = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * 280,
      y: ((clientY - rect.top) / rect.height) * 280,
    };
  }, []);

  const findNearestDot = useCallback((pt: { x: number; y: number }): number | null => {
    for (const d of DOT_COORDS) {
      const dx = pt.x - d.x;
      const dy = pt.y - d.y;
      if (dx * dx + dy * dy <= HIT_RADIUS * HIT_RADIUS) {
        return d.id;
      }
    }
    return null;
  }, []);

  const tryAddDot = useCallback((dotId: number) => {
    const curr = selectedRef.current;
    if (curr.includes(dotId)) return;

    // Auto-include any skipped middle dot (matches Android native pattern behavior)
    if (curr.length > 0) {
      const prev = curr[curr.length - 1];
      const pr = Math.floor(prev / 3);
      const pc = prev % 3;
      const nr = Math.floor(dotId / 3);
      const nc = dotId % 3;
      if ((pr + nr) % 2 === 0 && (pc + nc) % 2 === 0) {
        const mid = ((pr + nr) / 2) * 3 + (pc + nc) / 2;
        if (mid !== prev && mid !== dotId && !curr.includes(mid)) {
          const nextWithMid = [...curr, mid, dotId];
          selectedRef.current = nextWithMid;
          setSelected(nextWithMid);
          return;
        }
      }
    }

    const next = [...curr, dotId];
    selectedRef.current = next;
    setSelected(next);
  }, []);

  const resetPattern = useCallback(() => {
    selectedRef.current = [];
    setSelected([]);
    setPointerPos(null);
    setDrawing(false);
    setLocalError(null);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setLocalError(null);
    selectedRef.current = [];
    setSelected([]);
    setDrawing(true);
    const pt = toSvgPoint(e.clientX, e.clientY);
    if (pt) {
      setPointerPos(pt);
      const hit = findNearestDot(pt);
      if (hit !== null) {
        tryAddDot(hit);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing || disabled) return;
    e.preventDefault();
    const pt = toSvgPoint(e.clientX, e.clientY);
    if (!pt) return;
    setPointerPos(pt);
    const hit = findNearestDot(pt);
    if (hit !== null) {
      tryAddDot(hit);
    }
  };

  const handlePointerUp = () => {
    if (!drawing) return;
    setDrawing(false);
    setPointerPos(null);
    const pattern = [...selectedRef.current];
    if (pattern.length === 0) return;

    if (pattern.length < minDots) {
      setLocalError(`Connect at least ${minDots} dots (${pattern.length} drawn).`);
      setTimeout(() => {
        selectedRef.current = [];
        setSelected([]);
      }, 450);
      return;
    }

    onFirstPatternDrawn?.(pattern);
    onComplete(pattern);
    setTimeout(() => {
      selectedRef.current = [];
      setSelected([]);
    }, 350);
  };

  const activeError = localError || errorText;
  const strokeColor = activeError ? '#dc2626' : '#047857';

  return (
    <div className="flex flex-col items-center">
      <div
        className={`relative select-none rounded-2xl border bg-slate-50 p-3 transition-colors dark:bg-slate-950 ${
          activeError
            ? 'border-red-400 dark:border-red-700'
            : 'border-slate-200 dark:border-slate-800'
        } ${disabled ? 'opacity-50' : ''}`}
      >
        <svg
          ref={svgRef}
          viewBox="0 0 280 280"
          className="h-[248px] w-[248px] cursor-crosshair touch-none sm:h-[268px] sm:w-[268px]"
          role="application"
          aria-label={mode === 'setup' ? 'Draw your new Admin unlock pattern' : 'Draw your Admin unlock pattern'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Connected line segments */}
          {selected.map((dotId, idx) => {
            if (idx === 0) return null;
            const prev = DOT_COORDS[selected[idx - 1]];
            const curr = DOT_COORDS[dotId];
            return (
              <line
                key={`${prev.id}-${curr.id}`}
                x1={prev.x}
                y1={prev.y}
                x2={curr.x}
                y2={curr.y}
                stroke={strokeColor}
                strokeWidth="6"
                strokeLinecap="round"
                opacity="0.85"
              />
            );
          })}

          {/* Trailing active finger line */}
          {drawing && pointerPos && selected.length > 0 && (
            <line
              x1={DOT_COORDS[selected[selected.length - 1]].x}
              y1={DOT_COORDS[selected[selected.length - 1]].y}
              x2={pointerPos.x}
              y2={pointerPos.y}
              stroke={strokeColor}
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.4"
            />
          )}

          {/* 3x3 Dots */}
          {DOT_COORDS.map((dot) => {
            const orderIdx = selected.indexOf(dot.id);
            const isPicked = orderIdx !== -1;
            return (
              <g key={dot.id}>
                {isPicked && (
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={24}
                    fill={strokeColor}
                    opacity="0.16"
                  />
                )}
                <circle
                  cx={dot.x}
                  cy={dot.y}
                  r={isPicked ? 11 : 8}
                  fill={isPicked ? strokeColor : '#64748b'}
                  className="transition-all duration-100"
                />
                {isPicked && (
                  <text
                    x={dot.x}
                    y={dot.y + 4}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#ffffff"
                    className="pointer-events-none select-none font-mono"
                  >
                    {orderIdx + 1}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-2.5 flex min-h-[22px] items-center justify-center gap-3 text-xs">
        {activeError ? (
          <span className="font-medium text-red-700 dark:text-red-400">{activeError}</span>
        ) : (
          <span className="text-slate-500 dark:text-slate-400">
            {drawing
              ? `${selected.length} / ${minDots}+ dots connected`
              : `Swipe to connect at least ${minDots} dots`}
          </span>
        )}
        {selected.length > 0 && !drawing && (
          <button
            type="button"
            onClick={resetPattern}
            className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <RotateCcw className="h-3 w-3" />
            Clear
          </button>
        )}
      </div>
    </div>
  );
};
