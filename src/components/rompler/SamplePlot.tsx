import { useMemo, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { samplePeaks } from '../../rompler/samplePlot';

const BUCKETS = 1024;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;

const PlotBox = styled.div<{ $height: number }>`
  position: relative;
  width: 100%;
  height: ${(p) => p.$height}px;
  box-sizing: border-box;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  overflow: hidden;
`;

const ChannelLabel = styled.div`
  position: absolute;
  top: 6px;
  left: 10px;
  z-index: 1;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: ${(p) => p.theme.colors.textMuted};
  pointer-events: none;
`;

const Svg = styled.svg`
  display: block;
  width: 100%;
  height: 100%;
`;

const Hint = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.85rem;
  color: ${(p) => p.theme.colors.textMuted};
  pointer-events: none;
`;

export interface SampleRange {
  start: number;
  end: number;
}

interface SamplePlotProps {
  samples: number[] | null;
  view: SampleRange;
  selection: SampleRange | null;
  onSelectionChange: (selection: SampleRange | null) => void;
  height?: number;
  label?: string;
}

/** Interactive waveform plot with a value/time grid and drag selection. */
export function SamplePlot({
  samples,
  view,
  selection,
  onSelectionChange,
  height = 320,
  label,
}: SamplePlotProps) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStartRef = useRef<number | null>(null);

  const width = BUCKETS;
  const midY = (PAD_TOP + (height - PAD_BOTTOM)) / 2;
  const amp = (height - PAD_TOP - PAD_BOTTOM) / 2;
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const yFor = (v: number) => midY - clamp(v) * amp;

  const total = samples?.length ?? 0;
  const viewStart = Math.max(0, Math.min(total, view.start));
  const viewEnd = Math.max(viewStart, Math.min(total, view.end));
  const viewLen = viewEnd - viewStart;

  const peaks = useMemo(
    () => samplePeaks(samples ?? [], BUCKETS, viewStart, viewEnd),
    [samples, viewStart, viewEnd],
  );

  const wavePath = useMemo(() => {
    if (peaks.length === 0) return '';
    const yForPeak = (v: number) => midY - clamp(v) * amp;
    const top: string[] = [];
    const bottom: string[] = [];
    for (let b = 0; b < peaks.length; b++) {
      const x = (b + 0.5).toFixed(2);
      top.push(`${x},${yForPeak(peaks[b].max).toFixed(2)}`);
      bottom.push(`${x},${yForPeak(peaks[b].min).toFixed(2)}`);
    }
    bottom.reverse();
    return `M ${top.join(' L ')} L ${bottom.join(' L ')} Z`;
  }, [peaks, midY, amp]);

  const linePath = useMemo(() => {
    if (!samples || viewLen === 0 || viewLen > BUCKETS) return '';
    const yForSample = (v: number) => midY - clamp(v) * amp;
    const pts: string[] = [];
    for (let i = viewStart; i < viewEnd; i++) {
      const f = (i - viewStart) / Math.max(1, viewLen - 1);
      pts.push(`${(f * width).toFixed(2)},${yForSample(samples[i]).toFixed(2)}`);
    }
    return `M ${pts.join(' L ')}`;
  }, [samples, viewStart, viewEnd, viewLen, midY, amp, width]);

  const indexToX = (index: number): number => {
    if (viewLen <= 0) return 0;
    return ((index - viewStart) / viewLen) * width;
  };

  const xToIndex = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg || viewLen <= 0) return viewStart;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return viewStart;
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(viewStart + fraction * viewLen);
  };

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (viewLen <= 0) return;
    const index = xToIndex(e.clientX);
    dragStartRef.current = index;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectionChange(null);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragStartRef.current === null) return;
    const index = xToIndex(e.clientX);
    const start = Math.min(dragStartRef.current, index);
    const end = Math.max(dragStartRef.current, index);
    onSelectionChange(end - start < 1 ? null : { start, end });
  };

  const endDrag = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragStartRef.current === null) return;
    dragStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const selRect = useMemo(() => {
    if (!selection || viewLen <= 0) return null;
    const start = Math.max(viewStart, Math.min(viewEnd, selection.start));
    const end = Math.max(viewStart, Math.min(viewEnd, selection.end));
    if (end - start < 1) return null;
    const x1 = indexToX(start);
    const x2 = indexToX(end);
    return { x: x1, w: Math.max(1, x2 - x1) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, viewStart, viewEnd, viewLen]);

  const hLines = [-1, -0.5, 0, 0.5, 1];
  const vLines = [0.25, 0.5, 0.75];

  return (
    <PlotBox $height={height}>
      <Svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        style={{ cursor: viewLen > 0 ? 'crosshair' : 'default', touchAction: 'none' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onPointerCancel={endDrag}
      >
        {hLines.map((v) => {
          const y = yFor(v);
          const isZero = v === 0;
          return (
            <line
              key={`h-${v}`}
              x1={0}
              y1={y}
              x2={width}
              y2={y}
              stroke={isZero ? 'rgba(150,150,150,0.55)' : 'rgba(128,128,128,0.22)'}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {vLines.map((f) => (
          <line
            key={`v-${f}`}
            x1={f * width}
            y1={PAD_TOP}
            x2={f * width}
            y2={height - PAD_BOTTOM}
            stroke="rgba(128,128,128,0.18)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {selRect && (
          <rect
            x={selRect.x}
            y={PAD_TOP}
            width={selRect.w}
            height={height - PAD_TOP - PAD_BOTTOM}
            fill="rgba(99,179,237,0.20)"
            stroke="rgba(99,179,237,0.9)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {linePath ? (
          <path
            d={linePath}
            fill="none"
            stroke="#ffd400"
            strokeWidth={1.2}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : (
          wavePath && (
            <path
              d={wavePath}
              fill="#ffd400"
              fillOpacity={0.28}
              stroke="#ffd400"
              strokeWidth={1}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )
        )}
      </Svg>
      {label && <ChannelLabel>{label}</ChannelLabel>}
      {peaks.length === 0 && (
        <Hint>{t('rompler.empty', 'Import a WAV to begin')}</Hint>
      )}
    </PlotBox>
  );
}

export default SamplePlot;
