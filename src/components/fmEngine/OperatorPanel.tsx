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
  border-radius: 8px;
  border: 1px solid ${props => props.$isHighlighted ? props.theme.colors.highlight : props.theme.colors.border};
  transition: ${props => props.$isHighlighted ? 'border-color 0.03s ease' : 'border-color 0.5s ease'};
  width: 100%;
  box-sizing: border-box;
  overflow: hidden;
  h3 {
    color: ${props => props.theme.colors.text};
    font-size: 1rem;
    text-align: center;
  }
`;

const PanelHeader = styled.div`
  background: rgba(0, 0, 0, 0.12);
  padding: 4px 8px;
  border-bottom: 1px solid ${props => props.theme.colors.border};
`;

const PanelBody = styled.div`
  padding: 6px;
`;

const Title = styled.h3`
  margin: 0;
`;

/** Holds the widget bar and waveform plot. Stacked by default; side by side
 *  (buttons left, plot right) in single-operator mode. */
const TopRow = styled.div<{ $single?: boolean }>`
  display: flex;
  flex-direction: ${props => (props.$single ? 'row' : 'column')};
  align-items: ${props => (props.$single ? 'center' : 'stretch')};
  justify-content: center;
  gap: 6px;
  margin-bottom: 6px;
`;

/** Top widget bar: Frequency, Fine Tune, Keyboard Tracking, Shape. */
const WidgetBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-shrink: 0;
`;

const WidgetBarRight = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const ControlsRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 0;
`;

const PlotWrap = styled.div<{ $single?: boolean }>`
  ${props => props.$single && 'flex: 1 1 auto; min-width: 0; max-width: 400px;'}
`;

interface OperatorPanelProps {
  opNumber: number;
  single?: boolean;
}

export const OperatorPanel = ({ opNumber, single = false }: OperatorPanelProps) => {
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
      <PanelHeader>
        <Title>{t('operator.title', { number: opNumber })}</Title>
      </PanelHeader>

      <PanelBody>
      <TopRow $single={single}>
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

        <PlotWrap $single={single}>
          <OscWaveformPlot operatorId={opId} />
        </PlotWrap>
      </TopRow>

      <AdsrControl operatorId={opId} height={single ? 300 : 160} />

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

      </PanelBody>
    </PanelContainer>
  );
};

export default React.memo(OperatorPanel)
