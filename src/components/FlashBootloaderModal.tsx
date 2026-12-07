import { useCallback, useRef, useState } from 'react';
import styled from 'styled-components';
import {
  describeBootloaderFlashError,
  flashBootloader,
  validateBootloaderFile,
} from '../serial/bootloaderFlash';
import { isWebUsbSupported, requestDfuDevice } from '../serial/dfuse';
import type { USBDevice } from '../serial/webUsb';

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

const StepItem = styled.li`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const StepList = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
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

type Phase = 'file' | 'dfu' | 'flash' | 'done';
type StepKey = 'file' | 'dfu' | 'flash';

const STEPS: { key: StepKey; label: string }[] = [
  { key: 'file', label: 'Choose your bootloader file' },
  { key: 'dfu', label: 'Select DFU device' },
  { key: 'flash', label: 'Flash bootloader' },
];

const PHASE_INDEX: Record<Phase, number> = { file: 0, dfu: 1, flash: 2, done: 3 };

function formatSpeed(bytesPerSec: number): string {
  return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
}

export function FlashBootloaderModal({ onClose }: { onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<Phase>('file');
  const [file, setFile] = useState<File | null>(null);
  const [device, setDevice] = useState<USBDevice | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [speed, setSpeed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorStep, setErrorStep] = useState<StepKey | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [bytesReady, setBytesReady] = useState(false);
  const bytesRef = useRef<Uint8Array | null>(null);

  const webUsb = isWebUsbSupported();
  const busy = flashing;

  const pickFile = useCallback(() => {
    inputRef.current?.click();
  }, []);

  const onFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (!chosen) return;
    const problem = validateBootloaderFile(chosen.name, chosen.size);
    if (problem) {
      setError(problem);
      setErrorStep('file');
      setFile(null);
      bytesRef.current = null;
      setBytesReady(false);
      return;
    }
    setError(null);
    setErrorStep(null);
    setFile(chosen);
    bytesRef.current = null;
    setBytesReady(false);
    setPhase('dfu');
    // Read the file now so the Flash click can start the transfer immediately.
    void chosen.arrayBuffer().then((buffer) => {
      bytesRef.current = new Uint8Array(buffer);
      setBytesReady(true);
    });
  }, []);

  const selectDfu = useCallback(async () => {
    setError(null);
    setErrorStep(null);
    try {
      // requestDevice() must run inside the click handler.
      const selected = await requestDfuDevice();
      setDevice(selected);
      setPhase('flash');
    } catch (e) {
      setError(describeBootloaderFlashError(e));
      setErrorStep('dfu');
    }
  }, []);

  const startFlash = useCallback(async () => {
    if (!device || !bytesRef.current) return;
    const bytes = bytesRef.current;
    setFlashing(true);
    setError(null);
    setErrorStep(null);
    setProgress({ loaded: 0, total: bytes.length });
    setSpeed(0);

    let sampleTime = performance.now();
    let sampleLoaded = 0;

    try {
      await flashBootloader(bytes, {
        device,
        onProgress: (loaded, total) => {
          const now = performance.now();
          const dt = now - sampleTime;
          if (dt >= 200) {
            setSpeed(((loaded - sampleLoaded) * 1000) / dt);
            sampleLoaded = loaded;
            sampleTime = now;
          }
          setProgress({ loaded, total });
        },
      });
      setPhase('done');
    } catch (e) {
      setError(describeBootloaderFlashError(e));
      setErrorStep('flash');
    } finally {
      setFlashing(false);
    }
  }, [device]);

  const phaseIndex = PHASE_INDEX[phase];
  const errorIndex = errorStep ? STEPS.findIndex((s) => s.key === errorStep) : -1;

  const stepStatus = (i: number): 'pending' | 'active' | 'done' | 'error' => {
    if (errorIndex === i) return 'error';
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
  const showProgress = flashing && progress.total > 0;

  const action = (() => {
    if (phase === 'file' || errorStep === 'file') {
      return { label: 'Choose bootloader', onClick: pickFile, disabled: false };
    }
    if (phase === 'dfu' || errorStep === 'dfu') {
      return { label: 'Select DFU', onClick: () => void selectDfu(), disabled: !webUsb };
    }
    if (phase === 'flash' || errorStep === 'flash') {
      return {
        label: flashing ? 'Flashing…' : 'Flash !',
        onClick: () => void startFlash(),
        disabled: flashing || !bytesReady,
      };
    }
    return { label: 'Close', onClick: onClose, disabled: false };
  })();

  return (
    <Overlay onClick={() => !busy && onClose()}>
      <Modal onClick={(e) => e.stopPropagation()}>
        <Header>
          <span>Flash bootloader</span>
          <CloseButton type="button" onClick={onClose} disabled={busy}>
            Close
          </CloseButton>
        </Header>

        <Body>
          <Hint>
            To start, the PreenFM3 must be in <strong>DFU mode</strong>. Enter DFU mode from the
            bootloader, or with the jumper/button on the PCB. On Linux you need a udev rule for{' '}
            <code>0483:df11</code>. The console connection drops while the device is in DFU mode.
          </Hint>

          {!webUsb ? (
            <StatusLine $ok={false}>
              WebUSB is not available in this browser. Use Chrome or Edge over https or localhost.
            </StatusLine>
          ) : null}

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
                {def.key === 'dfu' && device ? (
                  <StepDetail>
                    DFU device selected (0x{device.vendorId.toString(16).padStart(4, '0')}:
                    {device.productId.toString(16).padStart(4, '0')})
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
              Bootloader flashed. Don't forget to disconnect the boot0 jumper if you used it.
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

export default FlashBootloaderModal;
