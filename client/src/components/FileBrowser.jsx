import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import Breadcrumbs from './Breadcrumbs';
import MediaViewer, { detectMediaType } from './MediaViewer';
import UploadButton from './UploadButton';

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
    const entryPath = path ? `${path}/${entry.name}` : entry.name;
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

  return (
    <div>
      <Breadcrumbs path={path} onNavigate={setPath} />
      <UploadButton path={path} onUploaded={() => loadEntries(path)} onError={setError} />
      {error && <p role="alert">{error}</p>}
      <ul>
        {entries.map((entry) => (
          <li key={entry.name}>
            <button onClick={() => handleEntryClick(entry)}>
              {entry.type === 'directory' ? '📁' : '📄'} {entry.name}
            </button>
          </li>
        ))}
      </ul>
      {viewing && <MediaViewer path={viewing.path} type={viewing.type} onClose={() => setViewing(null)} />}
    </div>
  );
}
