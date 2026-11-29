import React from "react";
import styled from 'styled-components';

import AdsrControl from './operator/AdsrControl';
import { OscWaveformPlot } from './operator/OscWaveformPlot';
import { KeyboardTrackingSelect } from './operator/KeyboardTrackingSelect';
import { ShapeSelector } from './operator/ShapeSelector';
import KnobBase from '../knobs/KnobBase';
import SliderBase from '../knobs/SliderBase';
import { useThemeStore } from '../../theme/themeStore';
import { useOperator, updateOperator } from '../../stores/patchStore';
import { useFMSynthContext } from './FMSynthContext';
import { useTranslation } from 'react-i18next';
import { CAPABILITY_BITS } from '../../params';
import { useSupportsFeature } from '../../synth/useSynthCapabilities';

const PanelContainer = styled.div<{ $isHighlighted?: boolean }>`
  background-color: ${props => props.theme.colors.panelHover};
  padding: 6px;
  border-radius: 8px;
  border: 1px solid ${props => props.$isHighlighted ? props.theme.colors.highlight : props.theme.colors.border};
  box-shadow: ${props => props.$isHighlighted ? `0 0 10px ${props.theme.colors.highlightGlow}` : 'none'};
  transition: ${props => props.$isHighlighted ? 'border-color 0.03s ease, box-shadow 0.03s ease' : 'border-color 0.5s ease, box-shadow 0.5s ease'};
  width: 100%;
  box-sizing: border-box;
  h3 {
    color: ${props => props.theme.colors.text};
    font-size: 1rem;
    text-align: center;
  }
`;

const Title = styled.h3`
  margin: 0 0 4px;
`;

/** Top widget bar: Frequency, Fine Tune, Keyboard Tracking, Shape. */
const WidgetBar = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 6px;
`;

const WidgetBarRight = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 6px;
`;

const ControlsRow = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 0;
`;

const PlotWrap = styled.div`
  margin-bottom: 6px;
`;

interface OperatorPanelProps {
  opNumber: number;
}

export const OperatorPanel = ({ opNumber }: OperatorPanelProps) => {
  const selectedOperator = useOperator(opNumber);
  const { highlightedNode, setHighlightedNode } = useFMSynthContext();
  const { theme } = useThemeStore();
  const opId = opNumber;
  const isHighlighted = highlightedNode === opNumber;
  const { t } = useTranslation();
  const supportsOperatorPhase = useSupportsFeature(CAPABILITY_BITS.OPERATOR_PHASE);

  return (
    <PanelContainer
      $isHighlighted={isHighlighted}
      onMouseEnter={() => setHighlightedNode(opNumber)}
      onMouseLeave={() => setHighlightedNode(null)}
    >
      <Title>{t('operator.title', { number: opNumber })}</Title>

      <WidgetBar>
        <KnobBase
          label={t('operator.frequency')}
          value={selectedOperator?.frequency ?? 0}
          defaultValue={1}
          min={0}
          max={16}
          step={0.01}
          onChange={val => updateOperator(opId, { frequency: val })}
          renderLabel={(v: number) => v.toFixed(2)}
          labelPosition="top"
          color={theme.colors.knobFrequency}
          strokeColor={theme.colors.knobStroke}
          backgroundColor={theme.colors.knobBackground}
          size={54}
          knobRadius={15}
        />
        <KnobBase
          label={t('operator.fineTune')}
          value={selectedOperator?.detune ?? 0}
          defaultValue={0}
          min={-16}
          max={16}
          step={0.01}
          onChange={val => updateOperator(opId, { detune: val })}
          renderLabel={(v: number) => v.toFixed(2)}
          labelPosition="top"
          color={theme.colors.knobFrequency}
          strokeColor={theme.colors.knobStroke}
          backgroundColor={theme.colors.knobBackground}
          size={54}
          knobRadius={15}
        />
        <WidgetBarRight>
          <KeyboardTrackingSelect
            value={selectedOperator?.keyboardTracking ?? 1}
            onChange={(keyboardTracking) => updateOperator(opId, { keyboardTracking })}
          />
          <ShapeSelector operatorId={opId} />
        </WidgetBarRight>
      </WidgetBar>

      <PlotWrap>
        <OscWaveformPlot operatorId={opId} />
      </PlotWrap>

      <AdsrControl operatorId={opId} />

      {supportsOperatorPhase && (
        <ControlsRow>
          <SliderBase
            label={t('Phase')}
            value={selectedOperator?.phase ?? 0}
            min={0}
            max={360}
            step={1}
            onChange={val => updateOperator(opId, { phase: val })}
            renderLabel={(v: number) => `${Math.round(v)}°`}
            labelPosition="left"
            valuePosition="right"
            width={160}
            height={20}
            color={theme.colors.knobFrequency}
            strokeColor={theme.colors.knobStroke}
            backgroundColor={theme.colors.knobBackground}
          />
        </ControlsRow>
      )}

      {supportsOperatorPhase && (
        <ControlsRow>
          <SliderBase
            label={t('Warp')}
            value={selectedOperator?.warp ?? 0}
            min={-4}
            max={4}
            step={0.01}
            onChange={val => updateOperator(opId, { warp: val })}
            renderLabel={(v: number) => v.toFixed(2)}
            labelPosition="left"
            valuePosition="right"
            width={160}
            height={20}
            color={theme.colors.knobFrequency}
            strokeColor={theme.colors.knobStroke}
            backgroundColor={theme.colors.knobBackground}
          />
        </ControlsRow>
      )}

    </PanelContainer>
  );
};

export default React.memo(OperatorPanel)
