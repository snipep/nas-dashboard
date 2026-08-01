export default function Breadcrumbs({ path, onNavigate }) {
  const segments = path ? path.split('/') : [];

  return (
    <nav className="breadcrumbs">
      <button onClick={() => onNavigate('')}>Root</button>
      {segments.map((segment, index) => {
        const segmentPath = segments.slice(0, index + 1).join('/');
        return (
          <span key={segmentPath}>
            <span className="breadcrumb-sep"> / </span>
            <button onClick={() => onNavigate(segmentPath)}>{segment}</button>
          </span>
        );
      })}
    </nav>
  );
}
