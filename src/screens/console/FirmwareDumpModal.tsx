import { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { getPreenfm3Serial } from '../../serial/Preenfm3Serial';

const Overlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
`;

const Modal = styled.div`
  width: min(480px, 92vw);
  display: flex;
  flex-direction: column;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  overflow: hidden;
  font-family: var(--app-font-family);
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  font-size: 0.95rem;
  font-weight: 600;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
`;

const Body = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  font-size: 0.85rem;
`;

const PhaseLine = styled.div`
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
`;

const Speed = styled.span`
  color: ${(p) => p.theme.colors.primary};
  font-variant-numeric: tabular-nums;
`;

const ProgressTrack = styled.div`
  height: 8px;
  border-radius: 4px;
  overflow: hidden;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
`;

const ProgressFill = styled.div<{ $pct: number }>`
  height: 100%;
  width: ${(p) => p.$pct}%;
  border-radius: 4px;
  background: ${(p) => p.theme.colors.primary};
  transition: width 0.12s linear;
`;

const Percent = styled.div`
  font-size: 0.78rem;
  color: ${(p) => p.theme.colors.textMuted};
  text-align: right;
  font-variant-numeric: tabular-nums;
`;

const ResultBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border-radius: 6px;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
`;

const ResultRow = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
`;

const ResultValue = styled.span`
  color: ${(p) => p.theme.colors.primary};
  font-variant-numeric: tabular-nums;
`;

const StatusLine = styled.div<{ $ok: boolean }>`
  font-size: 0.82rem;
  color: ${(p) => (p.$ok ? '#37b24d' : '#ff7f7f')};
`;

const Actions = styled.div`
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 16px;
  border-top: 1px solid ${(p) => p.theme.colors.border};
`;

const Button = styled.button`
  font: inherit;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.button};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 7px 12px;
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

type Phase = 'dumping' | 'done' | 'error';

function formatSpeed(bytesPerSec: number): string {
  return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
}

/** Strip anything that is not safe in a file name. */
function safeVersion(version: string): string {
  return version.replace(/[^A-Za-z0-9._-]/g, '') || 'unknown';
}

function saveBlob(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FirmwareDumpModal({ onClose }: { onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>('dumping');
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [speed, setSpeed] = useState(0);
  const [result, setResult] = useState<{ version: string; crc: string; fileName: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  const run = useCallback(async () => {
    let sampleTime = performance.now();
    let sampleLoaded = 0;
    let lastUiUpdate = 0;

    try {
      const dump = await getPreenfm3Serial().dumpFirmware((loaded, total) => {
        const now = performance.now();
        const dt = now - sampleTime;
        if (dt >= 200) {
          setSpeed(((loaded - sampleLoaded) * 1000) / dt);
          sampleLoaded = loaded;
          sampleTime = now;
        }
        if (now - lastUiUpdate >= 100 || loaded >= total) {
          lastUiUpdate = now;
          setProgress({ loaded, total });
        }
      });

      const fileName = `pfm3_downloaded_${safeVersion(dump.version)}.bin`;
      saveBlob(dump.bytes, fileName);
      setResult({ version: dump.version, crc: dump.crc, fileName });
      setPhase('done');
    } catch (e) {
      setError((e as Error).message);
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run();
  }, [run]);

  const busy = phase === 'dumping';
  const pct =
    progress.total > 0 ? Math.min(100, (progress.loaded / progress.total) * 100) : 0;

  return (
    <Overlay onClick={() => !busy && onClose()}>
      <Modal onClick={(e) => e.stopPropagation()}>
        <Header>
          <span>Firmware dump</span>
        </Header>

        <Body>
          <PhaseLine>
            <span>
              {phase === 'dumping'
                ? 'Reading the running firmware…'
                : phase === 'done'
                  ? 'Firmware downloaded'
                  : 'Dump failed'}
            </span>
            {busy ? <Speed>{formatSpeed(speed)}</Speed> : null}
          </PhaseLine>

          <ProgressTrack>
            <ProgressFill $pct={pct} />
          </ProgressTrack>
          <Percent>
            {pct.toFixed(0)} % — {(progress.loaded / (1024 * 1024)).toFixed(2)} /{' '}
            {(progress.total / (1024 * 1024)).toFixed(2)} MB
          </Percent>

          {phase === 'done' && result ? (
            <ResultBox>
              <ResultRow>
                <span>File:</span>
                <ResultValue>{result.fileName}</ResultValue>
              </ResultRow>
              <ResultRow>
                <span>Version:</span>
                <ResultValue>{result.version}</ResultValue>
              </ResultRow>
              <ResultRow>
                <span>CRC32:</span>
                <ResultValue>{result.crc}</ResultValue>
              </ResultRow>
            </ResultBox>
          ) : null}

          {phase === 'error' && error ? <StatusLine $ok={false}>{error}</StatusLine> : null}
        </Body>

        <Actions>
          <Button type="button" onClick={onClose} disabled={busy}>
            {busy ? 'Dumping…' : 'Close'}
          </Button>
        </Actions>
      </Modal>
    </Overlay>
  );
}

export default FirmwareDumpModal;
