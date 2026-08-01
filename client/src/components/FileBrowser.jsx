import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import Breadcrumbs from './Breadcrumbs';
import EntryRow from './EntryRow';
import MediaViewer, { detectMediaType } from './MediaViewer';
import UploadButton from './UploadButton';

function joinPath(base, name) {
  return base ? `${base}/${name}` : name;
}

export default function FileBrowser() {
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState(null);
  const [viewing, setViewing] = useState(null);

  // Tracks the most recently requested path synchronously (updated on every
  // render, before any async fetch can resolve). Used to guard against
  // out-of-order /list responses clobbering the currently displayed path's
  // entries (e.g. two rapid navigations, or an upload refresh racing a
  // navigation away from the folder that was just uploaded to).
  const pathRef = useRef(path);
  pathRef.current = path;

  const loadEntries = useCallback((targetPath) => {
    apiFetch(`/files/list?path=${encodeURIComponent(targetPath)}`)
      .then((data) => {
        if (pathRef.current !== targetPath) return;
        setEntries(data.entries);
        setError(null);
      })
      .catch((err) => {
        if (pathRef.current !== targetPath) return;
        setError(err.message);
        setEntries([]);
      });
  }, []);

  useEffect(() => {
    loadEntries(path);
  }, [path, loadEntries]);

  function handleEntryClick(entry) {
    const entryPath = joinPath(path, entry.name);
    if (entry.type === 'directory') {
      setPath(entryPath);
      return;
    }
    const mediaType = detectMediaType(entry.name);
    if (mediaType) {
      setViewing({ path: entryPath, type: mediaType });
    } else {
      window.location.href = `/api/files/download?path=${encodeURIComponent(entryPath)}`;
    }
  }

  // Write access is not exposed by /list, so the controls are always rendered
  // and the backend's 403 is surfaced through the same error banner as any
  // other failure. Simplest thing that is still correct - the server, not the
  // UI, is the authority on permissions.
  async function runOperation(request) {
    setError(null);
    try {
      await request();
      loadEntries(pathRef.current);
    } catch (err) {
      setError(err.message);
    }
  }

  function handleNewFolder() {
    const name = window.prompt('New folder name');
    if (!name) return;
    runOperation(() =>
      apiFetch('/files/mkdir', {
        method: 'POST',
        body: JSON.stringify({ path: joinPath(path, name) }),
      })
    );
  }

  function handleRename(entry) {
    const newName = window.prompt(`Rename "${entry.name}" to:`, entry.name);
    if (!newName || newName === entry.name) return;
    runOperation(() =>
      apiFetch('/files/rename', {
        method: 'POST',
        body: JSON.stringify({ path: joinPath(path, entry.name), newName }),
      })
    );
  }

  function handleMove(entry) {
    const from = joinPath(path, entry.name);
    const to = window.prompt('Move to (full path from the root, including the new name):', from);
    if (!to || to === from) return;
    runOperation(() =>
      apiFetch('/files/move', { method: 'POST', body: JSON.stringify({ from, to }) })
    );
  }

  function handleDelete(entry) {
    if (!window.confirm(`Delete "${entry.name}"? This cannot be undone.`)) return;
    runOperation(() =>
      apiFetch('/files/delete', {
        method: 'DELETE',
        body: JSON.stringify({ path: joinPath(path, entry.name) }),
      })
    );
  }

  return (
    <div className="file-browser">
      <div className="file-browser-toolbar">
        <Breadcrumbs path={path} onNavigate={setPath} />
        <div className="toolbar-actions">
          <UploadButton path={path} onUploaded={() => loadEntries(path)} onError={setError} />
          <button onClick={handleNewFolder}>New Folder</button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <ul className="entry-list">
        {entries.map((entry) => (
          <EntryRow
            key={entry.name}
            entry={entry}
            onOpen={handleEntryClick}
            onRename={handleRename}
            onMove={handleMove}
            onDelete={handleDelete}
          />
        ))}
      </ul>
      {viewing && <MediaViewer path={viewing.path} type={viewing.type} onClose={() => setViewing(null)} />}
    </div>
  );
}
