import { useEffect, useMemo } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useOperator } from '../../../stores/patchStore';
import { useUserTablesStore } from '../../../stores/userTablesStore';
import type { WaveformType } from '../../../types/waveform';
import { isUserWaveform, oscSamplesFor } from '../../../utils/waveformSamples';
import { OSC_LEN } from '../../../serial/wavImport';

const PLOT_H = 70;
const PAD = 4;

const PlotBox = styled.div`
  position: relative;
  width: 100%;
  height: ${PLOT_H}px;
  box-sizing: border-box;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 4px;
  overflow: hidden;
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
  font-size: 0.7rem;
  color: ${(p) => p.theme.colors.textMuted};
  pointer-events: none;
`;

interface OscWaveformPlotProps {
  operatorId: number;
}

/** Read-only plot of the operator's current oscillator shape. */
export function OscWaveformPlot({ operatorId }: OscWaveformPlotProps) {
  const { t } = useTranslation();
  const operator = useOperator(operatorId);
  const userOsc = useUserTablesStore((s) => s.osc);
  const requestOsc = useUserTablesStore((s) => s.requestOsc);

  const waveform = (operator?.waveform ?? 'SINE') as WaveformType;
  const userIndex = isUserWaveform(waveform) ? Number(waveform.slice(4)) - 1 : -1;

  // Lazy-load the user table when the operator uses USERn.
  useEffect(() => {
    if (userIndex >= 0) requestOsc(userIndex);
  }, [userIndex, requestOsc]);

  const samples = useMemo(
    () => oscSamplesFor(waveform, userOsc, OSC_LEN),
    [waveform, userOsc],
  );

  const width = 300; // viewBox width; the SVG stretches to the panel width
  const height = PLOT_H;
  const midY = height / 2;
  const amp = (height - PAD * 2) / 2;

  const points = useMemo(() => {
    if (!samples || samples.length === 0) return '';
    const n = samples.length;
    const coords: string[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * width;
      const y = midY - Math.max(-1, Math.min(1, samples[i])) * amp;
      coords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return coords.join(' ');
  }, [samples, width, midY, amp]);

  const loadingHint =
    userIndex >= 0 && !samples ? t('operator.shapeLoading', 'Loading shape…') : null;

  return (
    <PlotBox>
      <Svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <line
          x1={0}
          y1={midY}
          x2={width}
          y2={midY}
          stroke="rgba(128,128,128,0.25)"
          strokeWidth={1}
        />
        {points && (
          <polyline
            points={points}
            fill="none"
            stroke="#ffd400"
            strokeWidth={1.2}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </Svg>

      {loadingHint && <Hint>{loadingHint}</Hint>}
    </PlotBox>
  );
}

export default OscWaveformPlot;
