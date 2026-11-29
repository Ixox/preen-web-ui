import { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useOperator, updateOperator } from '../../../stores/patchStore';
import { WAVEFORMS, type WaveformType } from '../../../types/waveform';

const ControlContainer = styled.div`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
`;

const ControlLabel = styled.label`
  color: ${(p) => p.theme.colors.textMuted};
  font-size: 0.75rem;
`;

/** Trigger styled like the compact StyledSelect used by Tracking. */
const Trigger = styled.button`
  background: ${(p) => p.theme.colors.button};
  color: ${(p) => p.theme.colors.text};
  border: 1px solid ${(p) => p.theme.colors.border};
  font-family: inherit;
  cursor: pointer;
  box-sizing: border-box;
  border-radius: 4px;
  padding: 4px 24px 4px 10px;
  font-size: 0.75rem;
  height: 30px;
  width: 110px;
  text-align: left;
  position: relative;

  &:hover {
    border-color: ${(p) => p.theme.colors.primary};
  }

  &::after {
    content: '▾';
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    color: ${(p) => p.theme.colors.textMuted};
    pointer-events: none;
  }
`;

const Popup = styled.div`
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 20;
  min-width: 130px;
  max-height: 280px;
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-radius: 6px;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
`;

const Option = styled.button<{ $active: boolean }>`
  text-align: left;
  font: inherit;
  font-size: 0.75rem;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
  border: 1px solid transparent;
  background: ${(p) => (p.$active ? p.theme.colors.buttonHover : 'transparent')};
  color: ${(p) => (p.$active ? '#ffd400' : p.theme.colors.text)};
  font-weight: ${(p) => (p.$active ? 700 : 400)};

  &:hover {
    background: ${(p) => p.theme.colors.buttonHover};
  }
`;

interface ShapeSelectorProps {
  operatorId: number;
}

/** Shape picker styled like the Tracking select: label + clickable current shape. */
export function ShapeSelector({ operatorId }: ShapeSelectorProps) {
  const { t } = useTranslation();
  const operator = useOperator(operatorId);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const waveform = (operator?.waveform ?? 'SINE') as WaveformType;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const id = setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(id);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <ControlContainer ref={wrapRef}>
      <ControlLabel>{t('operator.shape', 'Shape')}</ControlLabel>
      <Trigger type="button" onClick={() => setOpen((v) => !v)}>
        {t(`waveformSelector.types.${waveform}`)}
      </Trigger>
      {open && (
        <Popup>
          {WAVEFORMS.map((w) => (
            <Option
              key={w.name}
              type="button"
              $active={w.name === waveform}
              onClick={() => {
                updateOperator(operatorId, { waveform: w.name });
                setOpen(false);
              }}
            >
              {t(`waveformSelector.types.${w.name}`)}
            </Option>
          ))}
        </Popup>
      )}
    </ControlContainer>
  );
}

export default ShapeSelector;
