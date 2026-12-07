import { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { getPreenfm3Serial } from '../serial/Preenfm3Serial';
import { useSerialConnection } from '../serial/useSerialConnection';
import type { DirEntry } from '../serial/preenfm3Parse';

const SAMPLES_DIR = '0:/samples';

const Container = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: auto;
  width: min(720px, 100%);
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

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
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

const Checkbox = styled.input`
  margin: 0;
  flex-shrink: 0;
  cursor: pointer;
`;

const FileName = styled.span`
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const SelectAllRow = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  font-size: 0.8rem;
  color: ${(p) => p.theme.colors.textMuted};
  background: ${(p) => p.theme.colors.background};
  border-bottom: 1px solid ${(p) => p.theme.colors.border};
  cursor: pointer;
  user-select: none;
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

export function ManageSamples() {
  const { t } = useTranslation();
  const connected = useSerialConnection();

  const [files, setFiles] = useState<DirEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missingFolder, setMissingFolder] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!connected) return;
    setLoading(true);
    setError(null);
    setMissingFolder(false);
    setStatus(null);
    try {
      const entries = await getPreenfm3Serial().listDir(SAMPLES_DIR);
      setFiles(
        entries
          .filter((e) => !e.isDir && /\.wav$/i.test(e.name))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      // Drop selections whose file disappeared.
      setSelected((prev) => {
        if (prev.size === 0) return prev;
        const names = new Set(entries.map((e) => e.name));
        const next = new Set([...prev].filter((n) => names.has(n)));
        return next.size === prev.size ? prev : next;
      });
    } catch (e) {
      const message = (e as Error).message;
      if (/opendir fr=/.test(message)) {
        setMissingFolder(true);
        setFiles([]);
      } else {
        setError(message);
        setFiles([]);
      }
    } finally {
      setLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateFolder = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await getPreenfm3Serial().makeDir(SAMPLES_DIR);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [load]);

  const selectedEntries = (files ?? []).filter((f) => selected.has(f.name));
  const selectedCount = selectedEntries.length;
  const count = files?.length ?? 0;

  const toggleFile = useCallback((name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  // ── Drag selection ────────────────────────────────────────────────────────
  // Press on a row and drag over the list: every row under the cursor takes
  // the mode of the first row (select if it was unselected, deselect if it was
  // selected). Releasing the button ends the drag.
  const dragModeRef = useRef<boolean | null>(null);
  const suppressClickRef = useRef(false);

  const applyMode = useCallback((name: string, mode: boolean) => {
    setSelected((prev) => {
      if (prev.has(name) === mode) return prev;
      const next = new Set(prev);
      if (mode) next.add(name);
      else next.delete(name);
      return next;
    });
  }, []);

  const beginDrag = useCallback(
    (name: string) => {
      // A row already selected starts a deselect drag.
      const mode = !selected.has(name);
      dragModeRef.current = mode;
      suppressClickRef.current = true;
      applyMode(name, mode);
    },
    [selected, applyMode],
  );

  const extendDrag = useCallback(
    (name: string) => {
      const mode = dragModeRef.current;
      if (mode === null) return;
      applyMode(name, mode);
    },
    [applyMode],
  );

  useEffect(() => {
    const end = () => {
      dragModeRef.current = null;
    };
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
    };
  }, []);

  const allSelected = count > 0 && selectedCount === count;

  const toggleAll = useCallback(() => {
    setSelected((prev) => {
      const names = (files ?? []).map((f) => f.name);
      if (prev.size === names.length) return new Set();
      return new Set(names);
    });
  }, [files]);

  const openRename = useCallback(() => {
    if (selectedEntries.length !== 1) return;
    setRenameValue(selectedEntries[0].name);
    setRenameError(null);
    setRenaming(true);
  }, [selectedEntries]);

  const handleRename = useCallback(async () => {
    if (selectedEntries.length !== 1 || renameBusy) return;
    const from = `${SAMPLES_DIR}/${selectedEntries[0].name}`;
    const name = renameValue.trim();
    if (!name) {
      setRenameError(t('samples.renameEmpty', 'Enter a file name.'));
      return;
    }
    if (/[\\/]/.test(name)) {
      setRenameError(t('samples.renameNoPath', 'Enter a file name, not a path.'));
      return;
    }
    if (name === selectedEntries[0].name) {
      setRenaming(false);
      return;
    }
    const to = `${SAMPLES_DIR}/${name}`;
    setRenameBusy(true);
    setRenameError(null);
    try {
      await getPreenfm3Serial().renameFile(from, to);
      setRenaming(false);
      setSelected(new Set());
      setStatus({
        ok: true,
        text: t('samples.renamed', 'Renamed to {{path}}', { path: to }),
      });
      await load();
    } catch (e) {
      setRenameError((e as Error).message);
    } finally {
      setRenameBusy(false);
    }
  }, [selectedEntries, renameBusy, renameValue, load, t]);

  const handleConfirmDelete = useCallback(async () => {
    if (selectedEntries.length === 0 || deleting) return;
    setDeleting(true);
    setStatus(null);
    const names = selectedEntries.map((e) => e.name);
    const failed: string[] = [];
    try {
      for (const name of names) {
        try {
          await getPreenfm3Serial().deleteFile(`${SAMPLES_DIR}/${name}`);
        } catch {
          failed.push(name);
        }
      }
      setConfirming(false);
      setSelected(new Set());
      if (failed.length === 0) {
        setStatus({
          ok: true,
          text:
            names.length === 1
              ? t('samples.deleted', 'Deleted {{name}}', { name: names[0] })
              : t('samples.deletedMany', 'Deleted {{count}} files', { count: names.length }),
        });
      } else {
        setStatus({
          ok: false,
          text: t('samples.deleteFailedMany', '{{count}} deletion(s) failed: {{names}}', {
            count: failed.length,
            names: failed.join(', '),
          }),
        });
      }
      await load();
    } finally {
      setDeleting(false);
    }
  }, [selectedEntries, deleting, load, t]);

  return (
    <Container>
      <Panel>
        <Header>
          <Title>
            {t('samples.title', 'Samples')}
            <Count>{t('samples.count', '{{count}} / 32', { count })}</Count>
          </Title>
          <HeaderActions>
            <ActionButton
              type="button"
              onClick={() => void load()}
              disabled={!connected || loading}
            >
              {t('samples.refresh', 'Refresh')}
            </ActionButton>
            <ActionButton
              type="button"
              onClick={openRename}
              disabled={selectedCount !== 1 || deleting}
              title={
                selectedCount > 1
                  ? t('samples.renameOneOnly', 'Select a single file to rename')
                  : undefined
              }
            >
              {t('samples.rename', 'Rename')}
            </ActionButton>
            <DangerButton
              type="button"
              onClick={() => setConfirming(true)}
              disabled={selectedCount === 0 || deleting}
            >
              {selectedCount > 1
                ? t('samples.deleteN', 'Delete {{count}}', { count: selectedCount })
                : t('samples.delete', 'Delete')}
            </DangerButton>
          </HeaderActions>
        </Header>

        {!connected && (
          <Empty>{t('samples.notConnected', 'Not connected')}</Empty>
        )}

        {connected && error && <ErrorLine>{error}</ErrorLine>}
        {status && <StatusLine $ok={status.ok}>{status.text}</StatusLine>}

        {connected && !error && missingFolder && (
          <Empty>
            {t(
              'samples.missingFolder',
              'The 0:/samples folder does not exist on the device.',
            )}
            <ModalActions>
              <ActionButton type="button" onClick={() => void handleCreateFolder()}>
                {t('samples.createSamplesFolder', 'Create samples folder')}
              </ActionButton>
            </ModalActions>
          </Empty>
        )}

        {connected && !error && !missingFolder && (
          <FileList>
            {loading && <Empty>{t('samples.loading', 'Loading…')}</Empty>}
            {!loading && files && files.length === 0 && (
              <Empty>{t('samples.noFiles', 'No .wav files in 0:/samples')}</Empty>
            )}
            {!loading && files && files.length > 0 && (
              <SelectAllRow>
                <Checkbox
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = selectedCount > 0 && !allSelected;
                  }}
                  onChange={toggleAll}
                />
                {t('samples.selectAll', 'Select all')}
              </SelectAllRow>
            )}
            {!loading &&
              files?.map((entry) => (
                <FileRow
                  key={entry.name}
                  type="button"
                  $selected={selected.has(entry.name)}
                  onMouseDown={(e) => {
                    // Left button only; keep focus/selection behaviour intact.
                    if (e.button !== 0) return;
                    e.preventDefault();
                    beginDrag(entry.name);
                  }}
                  onMouseEnter={() => extendDrag(entry.name)}
                  onClick={() => {
                    // Mouse selection already happened on mousedown; only a
                    // keyboard activation should toggle here.
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    toggleFile(entry.name);
                  }}
                >
                  <Checkbox
                    type="checkbox"
                    checked={selected.has(entry.name)}
                    onChange={() => toggleFile(entry.name)}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={entry.name}
                  />
                  <FileName>{entry.name}</FileName>
                  <Size>{(entry.size / 1024).toFixed(1)} KB</Size>
                </FileRow>
              ))}
          </FileList>
        )}
      </Panel>

      {confirming && selectedEntries.length > 0 && (
        <Overlay onClick={() => !deleting && setConfirming(false)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>
              {selectedEntries.length > 1
                ? t('samples.deleteConfirmTitleMany', 'Delete {{count}} samples?', {
                    count: selectedEntries.length,
                  })
                : t('samples.deleteConfirmTitle', 'Delete sample?')}
            </ModalHeader>
            <ModalBody>
              {selectedEntries.length > 1
                ? t(
                    'samples.deleteConfirmBodyMany',
                    'Permanently delete {{count}} files from the device SD card? This cannot be undone.',
                    { count: selectedEntries.length },
                  )
                : t(
                    'samples.deleteConfirmBody',
                    'Permanently delete {{name}} from the device SD card? This cannot be undone.',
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
                onClick={() => setConfirming(false)}
                disabled={deleting}
              >
                {t('samples.cancel', 'Cancel')}
              </ActionButton>
              <DangerButton
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
              >
                {deleting ? t('samples.deleting', 'Deleting…') : t('samples.delete', 'Delete')}
              </DangerButton>
            </ModalActions>
          </Modal>
        </Overlay>
      )}

      {renaming && selectedEntries.length === 1 && (
        <Overlay onClick={() => !renameBusy && setRenaming(false)}>
          <Modal onClick={(e) => e.stopPropagation()}>
            <ModalHeader>{t('samples.renameTitle', 'Rename sample')}</ModalHeader>
            <ModalBody>
              {t('samples.renameBody', 'New file name:')}
              <RenameInput
                value={renameValue}
                autoFocus
                spellCheck={false}
                disabled={renameBusy}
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
              <RenamePathHint>{`${SAMPLES_DIR}/${renameValue.trim()}`}</RenamePathHint>
              {renameError ? <ErrorLine>{renameError}</ErrorLine> : null}
            </ModalBody>
            <ModalActions>
              <ActionButton
                type="button"
                onClick={() => setRenaming(false)}
                disabled={renameBusy}
              >
                {t('samples.cancel', 'Cancel')}
              </ActionButton>
              <ActionButton
                type="button"
                onClick={() => void handleRename()}
                disabled={renameBusy || !renameValue.trim()}
              >
                {renameBusy
                  ? t('samples.renaming', 'Renaming…')
                  : t('samples.rename', 'Rename')}
              </ActionButton>
            </ModalActions>
          </Modal>
        </Overlay>
      )}
    </Container>
  );
}

export default ManageSamples;
