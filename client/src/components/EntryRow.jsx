const ICON_BY_TYPE = { directory: '📁', file: '📄', unknown: '⚠️' };

export default function EntryRow({ entry, onOpen, onRename, onMove, onDelete }) {
  // The listing API reports `unknown` for entries it could not stat (dangling
  // symlink, removed mid-listing). There is nothing to open, but rename/delete
  // still make sense for clearing them out.
  const openable = entry.type !== 'unknown';

  return (
    <li>
      {openable ? (
        <button onClick={() => onOpen(entry)}>
          {ICON_BY_TYPE[entry.type]} {entry.name}
        </button>
      ) : (
        <span title="This entry could not be read">
          {ICON_BY_TYPE.unknown} {entry.name}
        </span>
      )}
      <button aria-label={`Rename ${entry.name}`} onClick={() => onRename(entry)}>
        Rename
      </button>
      <button aria-label={`Move ${entry.name}`} onClick={() => onMove(entry)}>
        Move
      </button>
      <button aria-label={`Delete ${entry.name}`} onClick={() => onDelete(entry)}>
        Delete
      </button>
    </li>
  );
}
