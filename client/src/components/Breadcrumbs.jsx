export default function Breadcrumbs({ path, onNavigate }) {
  const segments = path ? path.split('/') : [];

  return (
    <nav>
      <button onClick={() => onNavigate('')}>Root</button>
      {segments.map((segment, index) => {
        const segmentPath = segments.slice(0, index + 1).join('/');
        return (
          <span key={segmentPath}>
            {' / '}
            <button onClick={() => onNavigate(segmentPath)}>{segment}</button>
          </span>
        );
      })}
    </nav>
  );
}
