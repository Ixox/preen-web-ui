import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled, { keyframes } from 'styled-components';
import { useTranslation } from 'react-i18next';
import { SamplePlot, type SampleRange } from '../components/rompler/SamplePlot';
import { useRomplerStore, MAX_SAMPLE_NAME } from '../stores/romplerStore';
import { decodeWav, decodeWavBytes } from '../rompler/wavDecode';
import {
  applyRamp,
  convertForPush,
  cutRange,
  encodeMonoWav,
  encodeWav,
  isPushReady,
  keepRange,
  normalizeChannels,
  sanitizeSampleFileName,
  type RampDirection,
} from '../rompler/sampleOps';
import { playChannels, stopPlayback } from '../rompler/playback';
import { getPreenfm3Serial, TransferCancelledError } from '../serial/Preenfm3Serial';
import { useSerialConnection } from '../serial/useSerialConnection';
import type { DirEntry } from '../serial/preenfm3Parse';

const Container = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: auto;
`;

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  padding: 16px;
`;

const Toolbar = styled.div`
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
`;

const ToolbarLeft = styled.div`
  display: flex;
  gap: 8px;
  justify-self: start;
`;

const ToolbarCenter = styled.div`
  display: flex;
  justify-content: center;
`;

const ToolbarRight = styled.div`
  display: flex;
  gap: 8px;
  justify-self: end;
`;

const ActionButton = styled.button`
  background: ${(p) => p.theme.colors.button};
  color: ${(p) => p.theme.colors.text};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 7px 14px;
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;

  &:hover:not(:disabled) {
    background: ${(p) => p.theme.colors.buttonHover};
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const NameInput = styled.input`
  width: 8ch;
  min-width: 240px;
  font-family: var(--app-font-digit);
  font-size: 1.35rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-align: center;
  text-transform: uppercase;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 4px 6px;

  &:focus {
    outline: none;
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.6;
    cursor: default;
  }
`;

const InfoLine = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 0.8rem;
  color: ${(p) => p.theme.colors.textMuted};
`;

const BottomBar = styled.div`
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  padding-top: 4px;
`;

const BarGap = styled.div`
  width: 16px;
`;

const PlotWrap = styled.div`
  position: relative;
`;

const ChannelsWrap = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const indeterminate = keyframes`
  from { transform: translateX(-100%); }
  to { transform: translateX(400%); }
`;

type PopupKind = 'pending' | 'ok' | 'error';

const Popup = styled.div<{ $kind: PopupKind }>`
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, calc(-50% - 200px));
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 240px;
  max-width: min(420px, 90vw);
  padding: 14px 22px;
  border-radius: 8px;
  font-size: 1rem;
  font-weight: 600;
  color: ${(p) =>
    p.$kind === 'ok' ? '#7ddc8b' : p.$kind === 'error' ? '#ff7f7f' : p.theme.colors.text};
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid
    ${(p) =>
      p.$kind === 'ok' ? '#7ddc8b' : p.$kind === 'error' ? '#ff7f7f' : p.theme.colors.primary};
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  pointer-events: ${(p) => (p.$kind === 'pending' ? 'auto' : 'none')};
`;

const PopupCancel = styled.button`
  align-self: flex-end;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.button};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 5px 12px;
  cursor: pointer;

  &:hover {
    background: ${(p) => p.theme.colors.buttonHover};
    border-color: ${(p) => p.theme.colors.borderHover};
  }
`;

const PopupRow = styled.div`
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
`;

const PopupPercent = styled.span`
  font-family: var(--app-font-digit);
  font-size: 0.9rem;
  font-weight: 700;
  color: ${(p) => p.theme.colors.textMuted};
`;

const ProgressTrack = styled.div`
  height: 6px;
  border-radius: 3px;
  overflow: hidden;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
`;

const ProgressFill = styled.div<{ $pct: number | null; $kind: PopupKind }>`
  height: 100%;
  width: ${(p) => (p.$pct === null ? '30%' : `${p.$pct}%`)};
  border-radius: 3px;
  background: ${(p) =>
    p.$kind === 'ok' ? '#7ddc8b' : p.$kind === 'error' ? '#ff7f7f' : p.theme.colors.primary};
  transition: width 0.15s ease;
  animation: ${indeterminate} 1.1s ease-in-out infinite;
  ${(p) => p.$pct !== null && 'animation: none;'}
`;

const Overlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
`;

const Modal = styled.div`
  width: min(420px, 90vw);
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  overflow: hidden;
`;

const ModalHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  font-size: 0.9rem;
  font-weight: 600;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
`;

const FileList = styled.div`
  display: flex;
  flex-direction: column;
  overflow-y: auto;
`;

const FileRow = styled.button<{ $selected: boolean }>`
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 16px;
  font-size: 0.85rem;
  text-align: left;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => (p.$selected ? p.theme.colors.buttonHover : 'transparent')};
  border: none;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
  cursor: pointer;

  &:hover {
    background: ${(p) => p.theme.colors.buttonHover};
  }
`;

const ModalEmpty = styled.div`
  padding: 20px 16px;
  font-size: 0.85rem;
  color: ${(p) => p.theme.colors.textMuted};
  text-align: center;
`;

const ModalActions = styled.div`
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 16px;
  border-top: 1px solid ${(p) => p.theme.colors.border};
`;

const PlayButton = styled.button<{ $playing: boolean }>`
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1px solid ${(p) => (p.$playing ? '#f59f00' : '#2b8a3e')};
  background: ${(p) => (p.$playing ? '#f59f00' : '#2f9e44')};
  color: #fff;
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  transition: background 0.15s, border-color 0.15s;

  &:hover {
    background: ${(p) => (p.$playing ? '#f08c00' : '#37b24d')};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

export function RomplerEditor() {
  const { t } = useTranslation();
  const sample = useRomplerStore((s) => s.sample);
  const setSample = useRomplerStore((s) => s.setSample);
  const setChannels = useRomplerStore((s) => s.setChannels);
  const setName = useRomplerStore((s) => s.setName);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [view, setView] = useState<SampleRange | null>(null);
  const [selection, setSelection] = useState<SampleRange | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [popup, setPopup] = useState<{
    kind: PopupKind;
    text: string;
    progress: { loaded: number; total: number } | null;
  } | null>(null);
  const popupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [deviceFiles, setDeviceFiles] = useState<DirEntry[] | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [deviceMissingFolder, setDeviceMissingFolder] = useState(false);
  const historyRef = useRef<number[][][]>([]);
  const [historyDepth, setHistoryDepth] = useState(0);
  const connected = useSerialConnection();

  const showPopupMessage = useCallback((kind: PopupKind, text: string) => {
    if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    setPopup({ kind, text, progress: null });
    popupTimerRef.current = setTimeout(() => {
      setPopup(null);
      popupTimerRef.current = null;
    }, 2000);
  }, []);

  const updatePopupProgress = useCallback((loaded: number, total: number) => {
    setPopup((prev) =>
      prev && prev.kind === 'pending' ? { ...prev, progress: { loaded, total } } : prev,
    );
  }, []);

  useEffect(() => () => stopPlayback(), []);

  useEffect(
    () => () => {
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    },
    [],
  );

  // Stop playback whenever the underlying sample data changes.
  useEffect(() => {
    stopPlayback();
    setPlaying(false);
  }, [sample?.channels]);

  const HISTORY_LIMIT = 10;

  const pushHistory = useCallback((snapshot: number[][]) => {
    const stack = historyRef.current;
    stack.push(snapshot.map((c) => c.slice()));
    if (stack.length > HISTORY_LIMIT) stack.shift();
    setHistoryDepth(stack.length);
  }, []);

  const undo = useCallback(() => {
    const stack = historyRef.current;
    const prev = stack.pop();
    setHistoryDepth(stack.length);
    if (!prev) return;
    setChannels(prev.map((c) => c.slice()));
    setSelection(null);
    const len = prev[0]?.length ?? 0;
    setView((v) => {
      if (!v) return v;
      const end = Math.min(v.end, len);
      const start = Math.min(v.start, end);
      return end - start >= 1 ? { start, end } : null;
    });
  }, [setChannels]);

  const total = sample?.channels[0]?.length ?? 0;
  const effectiveView = useMemo<SampleRange>(() => {
    if (!view) return { start: 0, end: total };
    return { start: Math.max(0, Math.min(total, view.start)), end: Math.max(0, Math.min(total, view.end)) };
  }, [view, total]);

  const isZoomed =
    total > 0 && (effectiveView.start > 0 || effectiveView.end < total);
  const hasSelection =
    selection !== null && selection.end - selection.start >= 1;

  const resetView = useCallback(() => {
    setView(null);
    setSelection(null);
  }, []);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        setSample(await decodeWav(file));
        historyRef.current = [];
        setHistoryDepth(0);
        resetView();
      } catch (e) {
        showPopupMessage(
          'error',
          `${t('rompler.importError', 'Import failed')}: ${(e as Error).message}`,
        );
        console.error('[rompler] import failed', e);
      }
    },
    [setSample, resetView, showPopupMessage, t],
  );

  const handleConvert = useCallback(() => {
    if (!sample) return;
    pushHistory(sample.channels);
    const converted = convertForPush(sample.channels, sample.sampleRate);
    setSample({
      ...sample,
      channels: [converted.samples],
      sampleRate: 32000,
    });
    resetView();
  }, [sample, setSample, resetView, pushHistory]);

  const pushReady = !!sample && isPushReady(sample.channels, sample.sampleRate);

  const handlePush = useCallback(async () => {
    if (!sample || !pushReady || pushing) return;
    const fileName = sanitizeSampleFileName(sample.name);
    const remotePath = `0:/samples/${fileName}.wav`;
    const { wav } = encodeMonoWav(sample.channels[0], sample.sampleRate);
    setPushing(true);
    if (popupTimerRef.current) {
      clearTimeout(popupTimerRef.current);
      popupTimerRef.current = null;
    }
    setPopup({
      kind: 'pending',
      text: t('rompler.pushing', 'Pushing…'),
      progress: { loaded: 0, total: wav.length },
    });
    try {
      await getPreenfm3Serial().pushFile(remotePath, wav, updatePopupProgress);
      showPopupMessage(
        'ok',
        t('rompler.pushed', 'Pushed {{path}}', { path: `samples/${fileName}.wav` }),
      );
    } catch (e) {
      showPopupMessage(
        e instanceof TransferCancelledError ? 'ok' : 'error',
        e instanceof TransferCancelledError
          ? t('rompler.cancelled', 'Cancelled')
          : t('rompler.pushFailed', 'Push failed: {{msg}}', { msg: (e as Error).message }),
      );
    } finally {
      setPushing(false);
    }
  }, [sample, pushReady, pushing, t, updatePopupProgress, showPopupMessage]);

  const loadDeviceFiles = useCallback(async () => {
    setDeviceBusy(true);
    setDeviceError(null);
    setDeviceMissingFolder(false);
    try {
      const entries = await getPreenfm3Serial().listDir('0:/samples');
      setDeviceFiles(
        entries
          .filter((e) => !e.isDir && /\.wav$/i.test(e.name))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch (e) {
      const message = (e as Error).message;
      if (/opendir fr=/.test(message)) {
        setDeviceMissingFolder(true);
        setDeviceFiles([]);
      } else {
        setDeviceError(message);
        setDeviceFiles([]);
      }
    } finally {
      setDeviceBusy(false);
    }
  }, []);

  const openDeviceImport = useCallback(() => {
    if (!connected) return;
    setDeviceOpen(true);
    setDeviceFiles(null);
    void loadDeviceFiles();
  }, [connected, loadDeviceFiles]);

  const handleCreateFolder = useCallback(async () => {
    setDeviceBusy(true);
    setDeviceError(null);
    try {
      await getPreenfm3Serial().makeDir('0:/samples');
      await loadDeviceFiles();
    } catch (e) {
      setDeviceError((e as Error).message);
    } finally {
      setDeviceBusy(false);
    }
  }, [loadDeviceFiles]);

  const handlePullFile = useCallback(
    async (entry: DirEntry) => {
      setDeviceBusy(true);
      setDeviceError(null);
      if (popupTimerRef.current) {
        clearTimeout(popupTimerRef.current);
        popupTimerRef.current = null;
      }
      setPopup({
        kind: 'pending',
        text: t('rompler.pulling', 'Pulling {{name}}…', { name: entry.name }),
        progress: { loaded: 0, total: 0 },
      });
      try {
        const bytes = await getPreenfm3Serial().pullFile(
          `0:/samples/${entry.name}`,
          updatePopupProgress,
        );
        const decoded = await decodeWavBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), entry.name);
        setSample(decoded);
        historyRef.current = [];
        setHistoryDepth(0);
        resetView();
        setDeviceOpen(false);
        showPopupMessage(
          'ok',
          t('rompler.pulled', 'Pulled {{name}}', { name: entry.name }),
        );
      } catch (e) {
        if (e instanceof TransferCancelledError) {
          showPopupMessage('ok', t('rompler.cancelled', 'Cancelled'));
        } else {
          setDeviceError((e as Error).message);
          setPopup(null);
        }
      } finally {
        setDeviceBusy(false);
      }
    },
    [setSample, resetView, t, updatePopupProgress, showPopupMessage],
  );

  const handleCut = useCallback(() => {
    if (!sample || !selection) return;
    pushHistory(sample.channels);
    setChannels(sample.channels.map((ch) => cutRange(ch, selection.start, selection.end)));
    resetView();
  }, [sample, selection, setChannels, resetView, pushHistory]);

  const handleKeep = useCallback(() => {
    if (!sample || !selection) return;
    pushHistory(sample.channels);
    setChannels(sample.channels.map((ch) => keepRange(ch, selection.start, selection.end)));
    resetView();
  }, [sample, selection, setChannels, resetView, pushHistory]);

  const handleNormalize = useCallback(() => {
    if (!sample) return;
    pushHistory(sample.channels);
    setChannels(normalizeChannels(sample.channels));
  }, [sample, setChannels, pushHistory]);

  const handleZoom = useCallback(() => {    if (!selection) return;
    setView({ start: selection.start, end: selection.end });
    setSelection({ start: selection.start, end: selection.end });
  }, [selection]);

  const handleRamp = useCallback(
    (direction: RampDirection) => {
      if (!sample || !selection) return;
      pushHistory(sample.channels);
      setChannels(
        sample.channels.map((ch) => applyRamp(ch, selection.start, selection.end, direction)),
      );
    },
    [sample, selection, setChannels, pushHistory],
  );

  const handleSave = useCallback(() => {
    if (!sample) return;
    const wav = encodeWav(sample.channels, sample.sampleRate);
    const blob = new Blob([wav], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${sanitizeSampleFileName(sample.name)}.wav`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [sample]);

  const handlePlay = useCallback(() => {    if (!sample) return;
    if (playing) {
      stopPlayback();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    playChannels(
      sample.channels,
      sample.sampleRate,
      () => setPlaying(false),
      hasSelection && selection ? selection : effectiveView,
    );
  }, [sample, playing, hasSelection, selection, effectiveView]);

  const duration = sample ? total / sample.sampleRate : 0;
  const popupPct =
    popup?.progress && popup.progress.total > 0
      ? Math.round((popup.progress.loaded / popup.progress.total) * 100)
      : null;

  return (
    <Container>
      <Panel>
        <Toolbar>
          <ToolbarLeft>
            <ActionButton
              type="button"
              onClick={() => void handlePush()}
              disabled={!pushReady || !connected || pushing}
              title={
                !connected
                  ? t('rompler.notConnected', 'Not connected')
                  : !pushReady
                    ? t('rompler.pushNotReady', 'Convert to mono/32 kHz first')
                    : undefined
              }
            >
              {t('rompler.push', 'Push')}
            </ActionButton>
            {sample && (
              <ActionButton type="button" onClick={handleConvert}>
                {t('rompler.convert', 'Convert before push')}
              </ActionButton>
            )}
          </ToolbarLeft>
          <ToolbarCenter>
            <NameInput
              type="text"
              value={sample?.name ?? ''}
              maxLength={MAX_SAMPLE_NAME}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('rompler.name', 'NAME')}
              disabled={!sample}
              onChange={(e) => setName(e.target.value.slice(0, MAX_SAMPLE_NAME))}
            />
          </ToolbarCenter>
          <ToolbarRight>
            <ActionButton type="button" onClick={handleSave} disabled={!sample}>
              {t('rompler.save', 'Save')}
            </ActionButton>
            <ActionButton
              type="button"
              onClick={openDeviceImport}
              disabled={!connected}
              title={!connected ? t('rompler.notConnected', 'Not connected') : undefined}
            >
              {t('rompler.importFromDevice', 'Import from Preenfm')}
            </ActionButton>
            <ActionButton type="button" onClick={() => fileInputRef.current?.click()}>
              {t('rompler.import', 'Import')}
            </ActionButton>
            <input
              ref={fileInputRef}
              type="file"
              accept=".wav,audio/wav,audio/x-wav"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
          </ToolbarRight>
        </Toolbar>

        <PlotWrap>
          <ChannelsWrap>
            {(sample?.channels ?? [null]).map((channel, i) => {
              const multi = (sample?.channels.length ?? 0) > 1;
              return (
                <SamplePlot
                  key={i}
                  samples={channel}
                  view={effectiveView}
                  selection={selection}
                  onSelectionChange={setSelection}
                  height={multi ? 250 : 500}
                  label={multi ? (i === 0 ? 'L' : 'R') : undefined}
                />
              );
            })}
          </ChannelsWrap>
          {sample && (
            <PlayButton
              type="button"
              $playing={playing}
              onClick={handlePlay}
              title={playing ? t('rompler.stop', 'Stop') : t('rompler.play', 'Play')}
              aria-label={playing ? t('rompler.stop', 'Stop') : t('rompler.play', 'Play')}
            >
              {playing ? '■' : '▶'}
            </PlayButton>
          )}
        </PlotWrap>

        {sample && (
          <InfoLine>
            <span>
              {t('rompler.rate', 'Sample rate')}: {sample.sampleRate} Hz
            </span>
            <span>
              {t('rompler.channels', 'Channels')}: {sample.channels.length}
            </span>
            <span>
              {t('rompler.duration', 'Duration')}: {duration.toFixed(2)} s
            </span>
            <span>
              {t('rompler.length', 'Samples')}: {total}
            </span>
            {isZoomed && (
              <span>
                {t('rompler.view', 'View')}: {effectiveView.start}–{effectiveView.end}
              </span>
            )}
          </InfoLine>
        )}

        {sample && (
          <BottomBar>
            <ActionButton type="button" onClick={undo} disabled={historyDepth === 0}>
              {t('rompler.undo', 'Undo')}
            </ActionButton>
            <BarGap />
            <ActionButton type="button" onClick={handleKeep} disabled={!hasSelection}>
              {t('rompler.keep', 'Keep')}
            </ActionButton>
            <ActionButton type="button" onClick={handleCut} disabled={!hasSelection}>
              {t('rompler.cut', 'Cut')}
            </ActionButton>
            <ActionButton type="button" onClick={handleNormalize} disabled={!sample}>
              {t('rompler.normalize', 'Normalize')}
            </ActionButton>
            <BarGap />
            <ActionButton type="button" onClick={() => handleRamp('up')} disabled={!hasSelection}>
              {t('rompler.rampUp', 'Ramp up')}
            </ActionButton>
            <ActionButton type="button" onClick={() => handleRamp('down')} disabled={!hasSelection}>
              {t('rompler.rampDown', 'Ramp down')}
            </ActionButton>
            <BarGap />
            <ActionButton type="button" onClick={handleZoom} disabled={!hasSelection}>
              {t('rompler.zoom', 'Zoom')}
            </ActionButton>
            <ActionButton type="button" onClick={resetView} disabled={!isZoomed}>
              {t('rompler.reset', 'Reset view')}
            </ActionButton>
          </BottomBar>
        )}
      </Panel>

      {popup && (
        <Popup $kind={popup.kind}>
          <PopupRow>
            <span>{popup.text}</span>
            {popupPct !== null && <PopupPercent>{popupPct}%</PopupPercent>}
          </PopupRow>
          {popup.progress && (
            <ProgressTrack>
              <ProgressFill $pct={popupPct} $kind={popup.kind} />
            </ProgressTrack>
          )}
          {popup.kind === 'pending' && (
            <PopupCancel type="button" onClick={() => getPreenfm3Serial().requestCancel()}>
              {t('rompler.cancel', 'Cancel')}
            </PopupCancel>
          )}
        </Popup>
      )}

      {deviceOpen && (
        <Overlay onClick={() => setDeviceOpen(false)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>
              <span>{t('rompler.importFromDevice', 'Import from Preenfm')}</span>
              <ActionButton type="button" onClick={() => setDeviceOpen(false)}>
                {t('rompler.close', 'Close')}
              </ActionButton>
            </ModalHeader>
            <FileList>
              {deviceBusy && <ModalEmpty>{t('rompler.loading', 'Loading…')}</ModalEmpty>}
              {!deviceBusy && deviceError && <ModalEmpty>{deviceError}</ModalEmpty>}
              {!deviceBusy && !deviceError && deviceMissingFolder && (
                <ModalEmpty>
                  {t(
                    'rompler.missingFolder',
                    'The 0:/samples folder does not exist on the device.',
                  )}
                </ModalEmpty>
              )}
              {!deviceBusy && !deviceError && deviceFiles && deviceFiles.length === 0 && !deviceMissingFolder && (
                <ModalEmpty>{t('rompler.noFiles', 'No .wav files in 0:/samples')}</ModalEmpty>
              )}
              {!deviceBusy &&
                !deviceError &&
                deviceFiles?.map((entry) => (
                  <FileRow
                    key={entry.name}
                    type="button"
                    $selected={false}
                    onClick={() => void handlePullFile(entry)}
                  >
                    <span>{entry.name}</span>
                    <span>{(entry.size / 1024).toFixed(1)} KB</span>
                  </FileRow>
                ))}
            </FileList>
            {!deviceBusy && deviceMissingFolder && (
              <ModalActions>
                <ActionButton type="button" onClick={() => setDeviceOpen(false)}>
                  {t('rompler.cancel', 'Cancel')}
                </ActionButton>
                <ActionButton type="button" onClick={() => void handleCreateFolder()}>
                  {t('rompler.createSamplesFolder', 'Create samples folder')}
                </ActionButton>
              </ModalActions>
            )}
          </Modal>
        </Overlay>
      )}
    </Container>
  );
}

export default RomplerEditor;
