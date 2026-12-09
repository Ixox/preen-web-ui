import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { getPreenfm3Serial } from '../serial/Preenfm3Serial';
import { useSerialConnection } from '../serial/useSerialConnection';
import type { DirEntry } from '../serial/preenfm3Parse';
import {
  checkPushName,
  filterKindFiles,
  kindPath,
  splitName,
  validateBaseName,
  type SdFileKind,
} from './sdCardHelpers';

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  padding: 16px;
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
`;

const Title = styled.div`
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 1rem;
  font-weight: 600;
  color: ${(p) => p.theme.colors.text};
`;

const Count = styled.span`
  font-family: var(--app-font-digit);
  font-size: 0.9rem;
  font-weight: 700;
  color: ${(p) => p.theme.colors.textMuted};
`;

const HeaderActions = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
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

const DangerButton = styled(ActionButton)`
  color: #ff7f7f;
  border-color: #7a2f2f;

  &:hover:not(:disabled) {
    background: #3a1d1d;
  }
`;

const FileList = styled.div`
  display: flex;
  flex-direction: column;
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  overflow: hidden;
  user-select: none;
`;

const FileRow = styled.button<{ $selected: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  font-size: 0.85rem;
  text-align: left;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => (p.$selected ? p.theme.colors.buttonHover : 'transparent')};
  border: none;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
  cursor: pointer;

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: ${(p) => p.theme.colors.buttonHover};
  }
`;

const FileName = styled.span`
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--app-font-digit);
`;

const Size = styled.span`
  color: ${(p) => p.theme.colors.textMuted};
`;

const Empty = styled.div`
  padding: 20px 14px;
  font-size: 0.85rem;
  color: ${(p) => p.theme.colors.textMuted};
  text-align: center;
`;

const ErrorLine = styled.div`
  font-size: 0.8rem;
  color: #ff7f7f;
`;

const StatusLine = styled.div<{ $ok: boolean }>`
  font-size: 0.8rem;
  color: ${(p) => (p.$ok ? '#37b24d' : '#ff7f7f')};
`;

const ProgressTrack = styled.div`
  margin-top: 10px;
  height: 6px;
  border-radius: 3px;
  overflow: hidden;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
`;

const ProgressFill = styled.div<{ $pct: number | null }>`
  height: 100%;
  width: ${(p) => (p.$pct === null ? '100%' : `${p.$pct}%`)};
  border-radius: 3px;
  background: ${(p) => p.theme.colors.primary};
  opacity: ${(p) => (p.$pct === null ? 0.4 : 1)};
  transition: width 0.15s ease;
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
  display: flex;
  flex-direction: column;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  overflow: hidden;
`;

const ModalHeader = styled.div`
  padding: 14px 16px;
  font-size: 0.95rem;
  font-weight: 600;
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
`;

const ModalBody = styled.div`
  padding: 16px;
  font-size: 0.85rem;
  line-height: 1.5;
  color: ${(p) => p.theme.colors.text};
`;

const ModalActions = styled.div`
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 16px;
  border-top: 1px solid ${(p) => p.theme.colors.border};
`;

const RenameInput = styled.input`
  width: 100%;
  box-sizing: border-box;
  margin-top: 10px;
  padding: 8px 10px;
  font: inherit;
  font-family: var(--app-font-digit);
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.controlBorder};
  border-radius: 6px;

  &:focus {
    outline: none;
    border-color: ${(p) => p.theme.colors.primary};
  }
`;

const RenamePathHint = styled.div`
  margin-top: 6px;
  font-family: var(--app-font-digit);
  font-size: 0.75rem;
  color: ${(p) => p.theme.colors.textMuted};
  overflow-wrap: anywhere;
`;

const HiddenInput = styled.input`
  display: none;
`;

interface PopupState {
  kind: 'pending' | 'ok' | 'error';
  text: string;
  progress: { loaded: number; total: number } | null;
}

interface PendingFile {
  name: string;
  bytes: Uint8Array;
}

/** Files read from the picker, waiting for the overwrite decision. */
interface PendingPush {
  files: PendingFile[];
  existing: string[];
}

/** Save a downloaded file to the local host. */
function downloadFile(name: string, bytes: Uint8Array): void {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export interface SdFilePanelProps {
  kind: SdFileKind;
}

/** One SD-card section: list, push, pull, rename and delete files of `kind`. */
export function SdFilePanel({ kind }: SdFilePanelProps) {
  const { t } = useTranslation();
  const connected = useSerialConnection();
  const label = t(kind.labelKey);

  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missingFolder, setMissingFolder] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const popupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [pendingPush, setPendingPush] = useState<PendingPush | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showPopup = useCallback((kind_: PopupState['kind'], text: string) => {
    if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    setPopup({ kind: kind_, text, progress: null });
    popupTimerRef.current = setTimeout(
      () => {
        setPopup(null);
        popupTimerRef.current = null;
      },
      kind_ === 'pending' ? 8000 : 2500,
    );
  }, []);

  const updateProgress = useCallback((loaded: number, total: number) => {
    setPopup((prev) =>
      prev && prev.kind === 'pending' ? { ...prev, progress: { loaded, total } } : prev,
    );
  }, []);

  useEffect(
    () => () => {
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    },
    [],
  );

  const load = useCallback(async () => {
    if (!connected) return;
    setLoading(true);
    setError(null);
    setMissingFolder(false);
    try {
      const list = await getPreenfm3Serial().listDir(kind.dir);
      const files = filterKindFiles(list, kind.ext);
      setEntries(files);
      // Drop selections whose file disappeared.
      setSelected((prev) => {
        if (prev.size === 0) return prev;
        const names = new Set(files.map((f) => f.name));
        const next = new Set([...prev].filter((n) => names.has(n)));
        return next.size === prev.size ? prev : next;
      });
    } catch (e) {
      const message = (e as Error).message;
      if (/opendir fr=/.test(message)) {
        setMissingFolder(true);
        setEntries([]);
      } else {
        setError(message);
        setEntries([]);
      }
      setSelected(new Set());
    } finally {
      setLoading(false);
    }
  }, [connected, kind.dir, kind.ext]);

  useEffect(() => {
    void load();
  }, [load]);

  const files = useMemo(() => entries ?? [], [entries]);
  const count = files.length;
  const selectedEntries = files.filter((f) => selected.has(f.name));
  const selectedCount = selectedEntries.length;
  const singleEntry = selectedCount === 1 ? selectedEntries[0] : null;
  const canAct = connected && !busy;

  const toggleFile = useCallback((name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  // ── Push ──────────────────────────────────────────────────────────────────
  /**
   * Start a progress popup that stays up until the batch ends: a multi-file
   * push can outlast the auto-clear timer, so the timer is dropped here.
   */
  const startProgress = useCallback((text: string, total: number) => {
    if (popupTimerRef.current) {
      clearTimeout(popupTimerRef.current);
      popupTimerRef.current = null;
    }
    setPopup({ kind: 'pending', text, progress: { loaded: 0, total } });
  }, []);

  /** Upload the files one after another, continuing past failures. */
  const pushBatch = useCallback(
    async (items: PendingFile[]) => {
      if (items.length === 0) return;
      setBusy(true);
      const failed: string[] = [];
      try {
        for (let i = 0; i < items.length; i++) {
          const { name, bytes } = items[i];
          startProgress(
            items.length === 1
              ? t('sdcard.pushing', 'Pushing {{name}}…', { name })
              : t('sdcard.pushingBatch', 'Pushing {{index}}/{{count}} — {{name}}…', {
                  index: i + 1,
                  count: items.length,
                  name,
                }),
            bytes.length,
          );
          try {
            await getPreenfm3Serial().pushFile(kindPath(kind, name), bytes, updateProgress);
          } catch {
            failed.push(name);
          }
        }

        const pushed = items.length - failed.length;
        if (failed.length === 0) {
          showPopup(
            'ok',
            items.length === 1
              ? t('sdcard.pushed', 'Pushed {{name}}', { name: items[0].name })
              : t('sdcard.pushedMany', 'Pushed {{count}} files', { count: items.length }),
          );
        } else if (pushed === 0) {
          showPopup(
            'error',
            t('sdcard.pushFailedMany', '{{count}} push(es) failed: {{names}}', {
              count: failed.length,
              names: failed.join(', '),
            }),
          );
        } else {
          showPopup(
            'error',
            t('sdcard.pushPartial', '{{pushed}} pushed, {{failed}} failed: {{names}}', {
              pushed,
              failed: failed.length,
              names: failed.join(', '),
            }),
          );
        }
        await load();
      } finally {
        setBusy(false);
      }
    },
    [kind, load, showPopup, startProgress, t, updateProgress],
  );

  const handleFilesPicked = useCallback(
    async (picked: File[]) => {
      if (picked.length === 0) return;

      // Refuse the whole batch when one file would not survive the device's
      // file system: wrong extension, or a name that is not 8.3.
      const wrongExt = picked.filter((f) => {
        const check = checkPushName(f.name, kind.ext);
        return !check.ok && check.error === 'extension';
      });
      if (wrongExt.length > 0) {
        showPopup(
          'error',
          t('sdcard.pushWrongExtMany', 'Only {{ext}} files can be pushed (bad: {{names}})', {
            ext: kind.ext,
            names: wrongExt.map((f) => f.name).join(', '),
          }),
        );
        return;
      }
      const badNames = picked.filter((f) => checkPushName(f.name, kind.ext).ok === false);
      if (badNames.length > 0) {
        showPopup(
          'error',
          t(
            'sdcard.pushBadName',
            'File names must be 8.3 (8 characters max, 3 for the extension): {{names}}',
            { names: badNames.map((f) => f.name).join(', ') },
          ),
        );
        return;
      }

      const files: PendingFile[] = [];
      for (const file of picked) {
        files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      }

      const existing = files
        .map((f) => f.name)
        .filter((name) => entries?.some((e) => e.name === name) ?? false);
      if (existing.length > 0) {
        setPendingPush({ files, existing });
        return;
      }
      await pushBatch(files);
    },
    [entries, kind.ext, pushBatch, showPopup, t],
  );

  // ── Pull ──────────────────────────────────────────────────────────────────
  /** Download every selected file, continuing past failures. */
  const handlePull = useCallback(async () => {
    const items = selectedEntries;
    if (items.length === 0) return;
    setBusy(true);
    const failed: string[] = [];
    try {
      for (let i = 0; i < items.length; i++) {
        const name = items[i].name;
        startProgress(
          items.length === 1
            ? t('sdcard.pulling', 'Pulling {{name}}…', { name })
            : t('sdcard.pullingBatch', 'Pulling {{index}}/{{count}} — {{name}}…', {
                index: i + 1,
                count: items.length,
                name,
              }),
          0,
        );
        try {
          const bytes = await getPreenfm3Serial().pullFile(
            kindPath(kind, name),
            updateProgress,
          );
          downloadFile(name, bytes);
        } catch {
          failed.push(name);
        }
      }

      const pulled = items.length - failed.length;
      if (failed.length === 0) {
        showPopup(
          'ok',
          items.length === 1
            ? t('sdcard.pulled', 'Downloaded {{name}}', { name: items[0].name })
            : t('sdcard.pulledMany', 'Downloaded {{count}} files', { count: items.length }),
        );
      } else if (pulled === 0) {
        showPopup(
          'error',
          t('sdcard.pullFailedMany', '{{count}} pull(s) failed: {{names}}', {
            count: failed.length,
            names: failed.join(', '),
          }),
        );
      } else {
        showPopup(
          'error',
          t('sdcard.pullPartial', '{{pulled}} downloaded, {{failed}} failed: {{names}}', {
            pulled,
            failed: failed.length,
            names: failed.join(', '),
          }),
        );
      }
    } finally {
      setBusy(false);
    }
  }, [kind, selectedEntries, showPopup, startProgress, t, updateProgress]);

  // ── Rename ────────────────────────────────────────────────────────────────
  const openRename = useCallback(() => {
    if (!singleEntry) return;
    // The extension belongs to the tab: only the base name is editable.
    setRenameValue(splitName(singleEntry.name).base);
    setRenameError(null);
    setRenaming(true);
  }, [singleEntry]);

  const handleRename = useCallback(async () => {
    if (!singleEntry || busy) return;
    const check = validateBaseName(renameValue);
    if (!check.ok) {
      setRenameError(
        check.error === 'empty'
          ? t('sdcard.renameEmpty', 'Enter a file name.')
          : check.error === 'path'
            ? t('sdcard.renameNoPath', 'Enter a file name, not a path.')
            : check.error === 'length'
              ? t('sdcard.renameTooLong', 'At most {{max}} characters', {
                  max: 8,
                })
              : t('sdcard.renameBadChars', 'No dots or spaces in the name'),
      );
      return;
    }
    const nextName = `${check.name}${kind.ext}`;
    if (nextName === singleEntry.name) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    setRenameError(null);
    try {
      await getPreenfm3Serial().renameFile(
        kindPath(kind, singleEntry.name),
        kindPath(kind, nextName),
      );
      setRenaming(false);
      setSelected(new Set());
      showPopup('ok', t('sdcard.renamed', 'Renamed to {{name}}', { name: nextName }));
      await load();
    } catch (e) {
      setRenameError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [kind, singleEntry, busy, renameValue, load, showPopup, t]);

  // ── Delete (always pull a backup first) ───────────────────────────────────
  /** Back each file up locally, then delete it; keeps going on failure. */
  const handleConfirmDelete = useCallback(async () => {
    const items = selectedEntries;
    if (items.length === 0 || busy) return;
    setBusy(true);
    const failed: string[] = [];
    try {
      for (let i = 0; i < items.length; i++) {
        const name = items[i].name;
        startProgress(
          items.length === 1
            ? t('sdcard.deleting', 'Deleting {{name}}…', { name })
            : t('sdcard.deletingBatch', 'Deleting {{index}}/{{count}} — {{name}}…', {
                index: i + 1,
                count: items.length,
                name,
              }),
          0,
        );
        try {
          // Safety copy first: if the pull fails, this file is left alone.
          const bytes = await getPreenfm3Serial().pullFile(
            kindPath(kind, name),
            updateProgress,
          );
          downloadFile(name, bytes);
          await getPreenfm3Serial().deleteFile(kindPath(kind, name));
        } catch {
          failed.push(name);
        }
      }

      const deleted = items.length - failed.length;
      setConfirmingDelete(false);
      if (failed.length === 0) {
        setSelected(new Set());
        showPopup(
          'ok',
          items.length === 1
            ? t('sdcard.deleted', 'Deleted {{name}}', { name: items[0].name })
            : t('sdcard.deletedMany', 'Deleted {{count}} files', { count: items.length }),
        );
      } else {
        setSelected(new Set(failed));
        showPopup(
          'error',
          deleted === 0
            ? t('sdcard.deleteFailedMany', '{{count}} deletion(s) failed: {{names}}', {
                count: failed.length,
                names: failed.join(', '),
              })
            : t('sdcard.deletePartial', '{{deleted}} deleted, {{failed}} failed: {{names}}', {
                deleted,
                failed: failed.length,
                names: failed.join(', '),
              }),
        );
      }
      await load();
    } finally {
      setBusy(false);
    }
  }, [kind, selectedEntries, busy, load, showPopup, startProgress, t, updateProgress]);

  const popupPct =
    popup?.progress && popup.progress.total > 0
      ? Math.round((popup.progress.loaded / popup.progress.total) * 100)
      : null;

  return (
    <Panel>
      <Header>
        <Title>
          {label}
          <Count>{count}</Count>
        </Title>
        <HeaderActions>
          <ActionButton
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!canAct}
            title={!connected ? t('sdcard.notConnected', 'Not connected') : undefined}
          >
            {t('sdcard.push', 'Push')}
          </ActionButton>
          <ActionButton
            type="button"
            onClick={() => void handlePull()}
            disabled={!canAct || selectedCount === 0}
          >
            {selectedCount > 1
              ? t('sdcard.pullN', 'Pull {{count}}', { count: selectedCount })
              : t('sdcard.pull', 'Pull')}
          </ActionButton>
          <ActionButton
            type="button"
            onClick={openRename}
            disabled={!canAct || singleEntry === null}
            title={
              selectedCount > 1
                ? t('sdcard.renameOneOnly', 'Select a single file to rename')
                : undefined
            }
          >
            {t('sdcard.rename', 'Rename')}
          </ActionButton>
          <DangerButton
            type="button"
            onClick={() => setConfirmingDelete(true)}
            disabled={!canAct || selectedCount === 0}
          >
            {selectedCount > 1
              ? t('sdcard.deleteN', 'Delete {{count}}', { count: selectedCount })
              : t('sdcard.delete', 'Delete')}
          </DangerButton>
        </HeaderActions>
      </Header>

      <HiddenInput
        ref={fileInputRef}
        type="file"
        accept={kind.ext}
        multiple
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) void handleFilesPicked(picked);
        }}
      />

      {!connected && <Empty>{t('sdcard.notConnected', 'Not connected')}</Empty>}

      {connected && error && <ErrorLine>{error}</ErrorLine>}
      {popup && popup.kind !== 'pending' && (
        <StatusLine $ok={popup.kind === 'ok'}>{popup.text}</StatusLine>
      )}
      {popup && popup.kind === 'pending' && (
        <>
          <StatusLine $ok>{popup.text}</StatusLine>
          <ProgressTrack>
            <ProgressFill $pct={popupPct} />
          </ProgressTrack>
        </>
      )}

      {connected && !error && missingFolder && (
        <Empty>
          {t('sdcard.missingFolder', 'The {{dir}} folder does not exist on the device.', {
            dir: kind.dir,
          })}
        </Empty>
      )}

      {connected && !error && !missingFolder && (
        <FileList>
          {loading && <Empty>{t('sdcard.loading', 'Loading…')}</Empty>}
          {!loading && count === 0 && (
            <Empty>
              {t('sdcard.noFiles', 'No {{ext}} files in {{dir}}', {
                ext: kind.ext,
                dir: kind.dir,
              })}
            </Empty>
          )}
          {!loading &&
            files.map((entry) => (
              <FileRow
                key={entry.name}
                type="button"
                $selected={selected.has(entry.name)}
                onClick={() => toggleFile(entry.name)}
              >
                <FileName>{entry.name}</FileName>
                <Size>{(entry.size / 1024).toFixed(1)} KB</Size>
              </FileRow>
            ))}
        </FileList>
      )}

      {confirmingDelete && selectedEntries.length > 0 && (
        <Overlay onClick={() => !busy && setConfirmingDelete(false)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>
              {selectedEntries.length > 1
                ? t('sdcard.deleteConfirmTitleMany', 'Delete {{count}} files?', {
                    count: selectedEntries.length,
                  })
                : t('sdcard.deleteConfirmTitle', 'Delete {{name}}?', {
                    name: selectedEntries[0].name,
                  })}
            </ModalHeader>
            <ModalBody>
              {selectedEntries.length > 1
                ? t(
                    'sdcard.deleteConfirmBodyMany',
                    'These {{count}} files will be downloaded to your computer, then deleted from the device SD card.',
                    { count: selectedEntries.length },
                  )
                : t(
                    'sdcard.deleteConfirmBody',
                    'The file {{name}} will be downloaded to your computer, then deleted from the device SD card.',
                    { name: selectedEntries[0].name },
                  )}
              {selectedEntries.length > 1 && (
                <ul style={{ margin: '10px 0 0', paddingLeft: 20 }}>
                  {selectedEntries.map((entry) => (
                    <li key={entry.name}>{entry.name}</li>
                  ))}
                </ul>
              )}
            </ModalBody>
            <ModalActions>
              <ActionButton
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={busy}
              >
                {t('sdcard.cancel', 'Cancel')}
              </ActionButton>
              <DangerButton
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={busy}
              >
                {busy
                  ? t('sdcard.deletingShort', 'Deleting…')
                  : t('sdcard.delete', 'Delete')}
              </DangerButton>
            </ModalActions>
          </Modal>
        </Overlay>
      )}

      {pendingPush && (
        <Overlay onClick={() => !busy && setPendingPush(null)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>
              {t('sdcard.overwriteTitle', 'Overwrite {{count}} existing file(s)?', {
                count: pendingPush.existing.length,
              })}
            </ModalHeader>
            <ModalBody>
              {t(
                'sdcard.overwriteBody',
                '{{count}} of the {{total}} selected file(s) already exist on the device:',
                { count: pendingPush.existing.length, total: pendingPush.files.length },
              )}
              <ul style={{ margin: '10px 0 0', paddingLeft: 20 }}>
                {pendingPush.existing.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </ModalBody>
            <ModalActions>
              <ActionButton
                type="button"
                onClick={() => setPendingPush(null)}
                disabled={busy}
              >
                {t('sdcard.cancel', 'Cancel')}
              </ActionButton>
              <ActionButton
                type="button"
                onClick={() => {
                  const { files, existing } = pendingPush;
                  setPendingPush(null);
                  void pushBatch(files.filter((f) => !existing.includes(f.name)));
                }}
                disabled={busy}
              >
                {t('sdcard.skipExisting', 'Skip existing')}
              </ActionButton>
              <ActionButton
                type="button"
                onClick={() => {
                  const { files } = pendingPush;
                  setPendingPush(null);
                  void pushBatch(files);
                }}
                disabled={busy}
              >
                {t('sdcard.overwriteAll', 'Overwrite all')}
              </ActionButton>
            </ModalActions>
          </Modal>
        </Overlay>
      )}

      {renaming && singleEntry && (
        <Overlay onClick={() => !busy && setRenaming(false)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>{t('sdcard.renameTitle', 'Rename file')}</ModalHeader>
            <ModalBody>
              {t('sdcard.renameBody', 'Name without the extension:')}
              <RenameInput
                value={renameValue}
                autoFocus
                spellCheck={false}
                maxLength={8}
                disabled={busy}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleRename();
                  } else if (e.key === 'Escape') {
                    setRenaming(false);
                  }
                }}
              />
              <RenamePathHint>
                {kindPath(kind, `${renameValue.trim()}${kind.ext}`)}
              </RenamePathHint>
              {renameError ? <ErrorLine>{renameError}</ErrorLine> : null}
            </ModalBody>
            <ModalActions>
              <ActionButton
                type="button"
                onClick={() => setRenaming(false)}
                disabled={busy}
              >
                {t('sdcard.cancel', 'Cancel')}
              </ActionButton>
              <ActionButton
                type="button"
                onClick={() => void handleRename()}
                disabled={busy || !renameValue.trim()}
              >
                {busy
                  ? t('sdcard.renaming', 'Renaming…')
                  : t('sdcard.rename', 'Rename')}
              </ActionButton>
            </ModalActions>
          </Modal>
        </Overlay>
      )}
    </Panel>
  );
}

export default SdFilePanel;
