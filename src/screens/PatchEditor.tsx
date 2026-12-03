import { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import OperatorPanel from '../components/fmEngine/OperatorPanel';
import { FMSynthProvider } from '../components/fmEngine/FMSynthContext';
import { FMAlgorithmSelector } from '../components/fmEngine/FMAlgorithmSelector';
import CarrierControls from '../components/fmEngine/CarrierControls';
import { useCurrentPatch, updateGlobal } from '../stores/patchStore';
import ModulationIndexesEditor from '../components/fmEngine/ModulationIndexesEditor';
import KnobBase from '../components/knobs/KnobBase';
import { useThemeStore } from '../theme/themeStore';
import { FilterEditor } from '../components/modulations/FilterEditor';

interface RowProps {
  width?: string | number;
}

const Row = styled.div<RowProps>`
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  margin: 0 auto;
  height: auto;
  width: ${(props) => (props.width ? props.width : '100%')};

  @media (max-width: 768px) {
    flex-direction: column;
    width: 100%;
  }
`;

const BaseFMGrid = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  width: 100%;

  background: ${props => props.theme.colors.panel};
  border-radius: 8px;
  border: 1px solid ${({ theme }) => theme.colors.border};

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
  }
`;


const OperatorTabs = styled.div`
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  width: 100%;
`;

const OperatorTab = styled.button<{ $active: boolean }>`
  background: ${p => (p.$active ? p.theme.colors.navActive : p.theme.colors.button)};
  color: ${p => (p.$active ? p.theme.colors.primary : p.theme.colors.text)};
  border: 1px solid ${p => p.theme.colors.border};
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 0.85rem;
  font-weight: ${p => (p.$active ? 700 : 500)};
  cursor: pointer;
  transition: background 0.15s, color 0.15s;

  &:hover {
    background: ${p => (p.$active ? p.theme.colors.navActive : p.theme.colors.buttonHover)};
  }
`;

const OperatorGrid = styled.div<{ $single?: boolean }>`
  display: grid;
  grid-template-columns: ${p => (p.$single ? '1fr' : 'repeat(3, minmax(0, 1fr))')};
  gap: 12px;
  padding: 8px;
  margin: 10px auto;
  width: 100%;
  box-sizing: border-box;
  background: ${props => props.theme.colors.panel};
  border-radius: 8px;
  border: 1px solid ${({ theme }) => theme.colors.border};

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
  }
  
  h3{
    margin:0;
  }
`;

const GlobalKnobWrapper = styled.div`
  @media (max-width: 768px) {
    transform: scale(0.85);
  }
`;

export function PatchEditor() {
  const { theme } = useThemeStore();
  const currentPatch = useCurrentPatch();
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<'all' | number>('all');

  if(!currentPatch) {
    return null;
  }

  const globalKnobs = (
    <>
      <GlobalKnobWrapper>
        <KnobBase
          size={55}
          knobRadius={18}
          min={0}
          max={16}
          step={1}
          value={currentPatch.global.velocitySensitivity}
          defaultValue={8}
          valuePosition="left"
          onChange={(val) =>
            updateGlobal({ velocitySensitivity: Math.round(val) })
          }
          color={theme.colors.knobVelocity}
          backgroundColor={theme.colors.knobBackground}
          strokeColor={theme.colors.knobStroke}
          renderLabel={(v) => Math.round(v)}
          label="Velocity"
        />
      </GlobalKnobWrapper>
      <GlobalKnobWrapper>
        {/* Note: Le nombre de voix n'est PAS récupéré lors du patch pull.
            C'est un paramètre du Mixer State (global instrument), pas du Patch.
            Sur PreenfM3, le NRPN [0,2] est réutilisé pour le Play Mode (Poly/Mono/Unison).
            Valeur par défaut : 8 voix (à ajuster manuellement si besoin). */}
        <KnobBase
          size={55}
          knobRadius={18}
          min={1}
          max={16}
          step={1}
          value={currentPatch.global.polyphony}
          defaultValue={8}
          valuePosition='left'
          onChange={(val) =>
            updateGlobal({ polyphony: Math.round(val) })
          }
          color={theme.colors.knobFrequency}
          backgroundColor={theme.colors.knobBackground}
          strokeColor={theme.colors.knobStroke}
          renderLabel={(v) => Math.round(v)}
          label="Voices*"
          title="Non récupéré du PreenfM3 (paramètre mixer). Ajuster manuellement."
        />
      </GlobalKnobWrapper>
      <GlobalKnobWrapper>
        <KnobBase
          size={55}
          knobRadius={18}
          min={0}
          max={12}
          step={1}
          value={currentPatch.global.glideTime}
          defaultValue={0}
          valuePosition='left'
          onChange={(val) =>
            updateGlobal({ glideTime: Math.round(val) })
          }
          color={theme.colors.knobLfo}
          backgroundColor={theme.colors.knobBackground}
          strokeColor={theme.colors.knobStroke}
          renderLabel={(v) => Math.round(v)}
          label="Glide"
        />
      </GlobalKnobWrapper>
    </>
  );

  return (
    <div className="editor-container">
      <FMSynthProvider patch={currentPatch}>
        <Row>
          <BaseFMGrid>
            <FMAlgorithmSelector globalKnobs={globalKnobs} />
            <ModulationIndexesEditor algorithm={currentPatch.algorithm} />
          </BaseFMGrid>
        </Row>
        

        <Row>
          <OperatorGrid $single={activeTab !== 'all'}>
            <OperatorTabs>
              <OperatorTab
                $active={activeTab === 'all'}
                onClick={() => setActiveTab('all')}
              >
                {t('operator.all')}
              </OperatorTab>
              {currentPatch.operators.map((op) => (
                <OperatorTab
                  key={op.id}
                  $active={activeTab === op.id}
                  onClick={() => setActiveTab(op.id)}
                >
                  {t('operator.title', { number: op.id })}
                </OperatorTab>
              ))}
            </OperatorTabs>

            {currentPatch.operators
              .filter((op) => activeTab === 'all' || op.id === activeTab)
              .map((op) => (
                <OperatorPanel
                  opNumber={op.id}
                  key={op.id}
                  single={activeTab !== 'all'}
                />
              ))}
          </OperatorGrid>
        </Row>
        
        <Row>
          <CarrierControls />
        </Row>

        <Row>
          <FilterEditor filterIndex={0} />
          <FilterEditor filterIndex={1} />
        </Row>

      </FMSynthProvider>
    </div>
  );
}