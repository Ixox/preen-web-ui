import { useCallback, useRef, useState } from 'react';
import styled from 'styled-components';
import { getPreenfm3Serial } from '../../serial/Preenfm3Serial';
import { startFirmwareFlash, uploadFirmware } from '../../serial/firmwareFlash';

/** Firmware must fit the application region (1920 KB). */
export const MAX_FIRMWARE_BYTES = 1920 * 1024;

const ORANGE = '#f0932b';
const GREEN = '#37b24d';
const RED = '#ff7f7f';

const Overlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
`;

const Modal = styled.div`
  width: min(560px, 92vw);
  max-height: 90vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  font-family: var(--app-font-family);
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  font-size: 1.15rem;
  font-weight: 600;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
`;

const Body = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px;
  font-size: 1rem;
`;

const Hint = styled.div`
  font-size: 0.95rem;
  line-height: 1.5;
  color: ${(p) => p.theme.colors.textMuted};

  code {
    color: ${(p) => p.theme.colors.text};
  }
`;

const StepList = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
`;

const StepItem = styled.li`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const Step = styled.div<{ $status: 'pending' | 'active' | 'done' | 'error' }>`
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 1.05rem;
  font-weight: ${(p) => (p.$status === 'pending' ? 400 : 600)};
  color: ${(p) =>
    p.$status === 'error'
      ? RED
      : p.$status === 'active'
        ? ORANGE
        : p.$status === 'done'
          ? GREEN
          : p.theme.colors.textMuted};
`;

const StepIcon = styled.span<{ $status: 'pending' | 'active' | 'done' | 'error' }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: 50%;
  font-size: 0.85rem;
  border: 2px solid
    ${(p) =>
      p.$status === 'error'
        ? RED
        : p.$status === 'active'
          ? ORANGE
          : p.$status === 'done'
            ? GREEN
            : p.theme.colors.border};
  color: ${(p) =>
    p.$status === 'error'
      ? RED
      : p.$status === 'active'
        ? ORANGE
        : p.$status === 'done'
          ? GREEN
          : p.theme.colors.textMuted};
`;

const StepDetail = styled.div`
  margin-left: 36px;
  font-size: 0.9rem;
  font-weight: 400;
  color: ${(p) => p.theme.colors.textMuted};
  overflow-wrap: anywhere;
`;

const ProgressTrack = styled.div`
  height: 10px;
  border-radius: 5px;
  overflow: hidden;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
`;

const ProgressFill = styled.div<{ $pct: number }>`
  height: 100%;
  width: ${(p) => p.$pct}%;
  border-radius: 5px;
  background: ${(p) => p.theme.colors.primary};
  transition: width 0.12s linear;
`;

const ProgressRow = styled.div`
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.9rem;
  color: ${(p) => p.theme.colors.textMuted};
  font-variant-numeric: tabular-nums;
`;

const StatusLine = styled.div<{ $ok: boolean }>`
  font-size: 1rem;
  line-height: 1.45;
  color: ${(p) => (p.$ok ? GREEN : RED)};
`;

const Actions = styled.div`
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 14px 18px;
  border-top: 1px solid ${(p) => p.theme.colors.border};
`;

const Button = styled.button`
  font: inherit;
  font-size: 1rem;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.button};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 9px 16px;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: ${(p) => p.theme.colors.buttonHover};
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
`;

const CloseButton = styled(Button)`
  padding: 5px 12px;
  font-size: 0.95rem;
`;

type Phase = 'file' | 'uploading' | 'ready' | 'flashing' | 'done';
type StepKey = 'file' | 'update' | 'flash';

const STEPS: { key: StepKey; label: string }[] = [
  { key: 'file', label: 'Select firmware file' },
  { key: 'update', label: 'Prepare firmware' },
  { key: 'flash', label: 'Ready to flash. press Flash' },
];

const PHASE_INDEX: Record<Phase, number> = { file: 0, uploading: 1, ready: 2, flashing: 2, done: 3 };

function formatSpeed(bytesPerSec: number): string {
  return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
}

export function FlashFirmwareModal({ onClose }: { onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<Phase>('file');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [speed, setSpeed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorStep, setErrorStep] = useState<StepKey | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [bytesReady, setBytesReady] = useState(false);

  const busy = phase === 'uploading' || flashing;

  const pickFile = useCallback(() => {
    inputRef.current?.click();
  }, []);

  const runUpload = useCallback(async (bytes: Uint8Array, size: number) => {
    setPhase('uploading');
    setError(null);
    setErrorStep(null);
    setProgress({ loaded: 0, total: size });
    setSpeed(0);

    let sampleTime = performance.now();
    let sampleLoaded = 0;

    try {
      await uploadFirmware(
        getPreenfm3Serial(),
        bytes,
        undefined,
        (loaded, total) => {
          const now = performance.now();
          const dt = now - sampleTime;
          if (dt >= 200) {
            setSpeed(((loaded - sampleLoaded) * 1000) / dt);
            sampleLoaded = loaded;
            sampleTime = now;
          }
          setProgress({ loaded, total });
        },
      );
      setPhase('ready');
    } catch (e) {
      setError((e as Error).message);
      setErrorStep('update');
      setPhase('file');
    }
  }, []);

  const onFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const chosen = e.target.files?.[0];
      e.target.value = '';
      if (!chosen) return;

      if (!/\.bin$/i.test(chosen.name)) {
        setError('Please choose a .bin firmware file.');
        setErrorStep('file');
        setFile(null);
        setBytesReady(false);
        return;
      }
      if (chosen.size > MAX_FIRMWARE_BYTES) {
        setError(
          `Firmware is too large (${(chosen.size / 1024).toFixed(0)} KB). Maximum is 1920 KB.`,
        );
        setErrorStep('file');
        setFile(null);
        setBytesReady(false);
        return;
      }

      setError(null);
      setErrorStep(null);
      setFile(chosen);
      setBytesReady(false);
      // Read the file now so the upload starts without a second wait.
      void chosen.arrayBuffer().then((buffer) => {
        const bytes = new Uint8Array(buffer);
        setBytesReady(true);
        void runUpload(bytes, chosen.size);
      });
    },
    [runUpload],
  );

  const startFlash = useCallback(async () => {
    if (!bytesReady) return;
    setFlashing(true);
    setError(null);
    setErrorStep(null);
    try {
      await startFirmwareFlash(getPreenfm3Serial());
      setPhase('done');
    } catch (e) {
      setError((e as Error).message);
      setErrorStep('flash');
    } finally {
      setFlashing(false);
    }
  }, [bytesReady]);

  const phaseIndex = PHASE_INDEX[phase];
  const errorIndex = errorStep ? STEPS.findIndex((s) => s.key === errorStep) : -1;

  const stepStatus = (i: number): 'pending' | 'active' | 'done' | 'error' => {
    if (errorIndex >= 0) {
      if (i === errorIndex) return 'error';
      if (i < errorIndex) return 'done';
      return 'pending';
    }
    if (i < phaseIndex) return 'done';
    if (i === phaseIndex) return 'active';
    return 'pending';
  };

  const stepIcon = (i: number): string => {
    const status = stepStatus(i);
    if (status === 'done') return '✓';
    if (status === 'error') return '✕';
    if (status === 'active') return '…';
    return String(i + 1);
  };

  const pct = progress.total > 0 ? Math.min(100, (progress.loaded / progress.total) * 100) : 0;
  const showProgress = phase === 'uploading' && progress.total > 0;

  const action = (() => {
    if (phase === 'done') {
      return { label: 'Close', onClick: onClose, disabled: false };
    }
    if (phase === 'uploading') {
      return { label: 'Updating…', onClick: () => {}, disabled: true };
    }    if (phase === 'ready' || phase === 'flashing') {
      return {
        label: flashing ? 'Flashing…' : 'Flash',
        onClick: () => void startFlash(),
        disabled: flashing || !bytesReady,
      };
    }
    return { label: 'Select firmware file', onClick: pickFile, disabled: false };
  })();

  return (
    <Overlay onClick={() => !busy && onClose()}>
      <Modal onClick={(e) => e.stopPropagation()}>
        <Header>
          <span>Flash firmware</span>
          <CloseButton type="button" onClick={onClose} disabled={busy}>
            Close
          </CloseButton>
        </Header>

        <Body>
          <Hint>
            Choose a firmware <code>.bin</code> file (max 1920 KB). It is uploaded to the SD card,
            then the device reboots into its bootloader to flash it.
          </Hint>

          <StepList>
            {STEPS.map((def, i) => (
              <StepItem key={def.key}>
                <Step $status={stepStatus(i)}>
                  <StepIcon $status={stepStatus(i)}>{stepIcon(i)}</StepIcon>
                  {def.label}
                </Step>
                {def.key === 'file' && file ? (
                  <StepDetail>
                    {file.name} — {(file.size / 1024).toFixed(1)} KB
                  </StepDetail>
                ) : null}
                {def.key === 'update' && phase !== 'file' && file ? (
                  <StepDetail>
                    {phase === 'uploading'
                      ? `Uploading… ${(progress.loaded / 1024).toFixed(0)} / ${(file.size / 1024).toFixed(0)} KB`
                      : 'Uploaded to the SD card'}
                  </StepDetail>
                ) : null}
              </StepItem>
            ))}
          </StepList>

          {showProgress ? (
            <>
              <ProgressTrack>
                <ProgressFill $pct={pct} />
              </ProgressTrack>
              <ProgressRow>
                <span>
                  {pct.toFixed(0)} % — {(progress.loaded / 1024).toFixed(1)} /{' '}
                  {(progress.total / 1024).toFixed(1)} KB
                </span>
                <span>{formatSpeed(speed)}</span>
              </ProgressRow>
            </>
          ) : null}

          {phase === 'done' ? (
            <StatusLine $ok>
              Firmware sent. The device reboots into the bootloader and flashes it — reconnect when
              it is back.
            </StatusLine>
          ) : null}
          {error ? <StatusLine $ok={false}>{error}</StatusLine> : null}
        </Body>

        <Actions>
          <Button type="button" onClick={action.onClick} disabled={action.disabled}>
            {action.label}
          </Button>
        </Actions>

        <input
          ref={inputRef}
          type="file"
          accept=".bin,application/octet-stream"
          style={{ display: 'none' }}
          onChange={onFileChange}
        />
      </Modal>
    </Overlay>
  );
}

export default FlashFirmwareModal;
