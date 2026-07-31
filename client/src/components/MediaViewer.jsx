const MEDIA_TYPE_BY_EXTENSION = {
  mp4: 'video', webm: 'video', mov: 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image',
};

export function detectMediaType(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  return MEDIA_TYPE_BY_EXTENSION[ext] || null;
}

export default function MediaViewer({ path, type, onClose }) {
  const src = `/api/files/stream?path=${encodeURIComponent(path)}`;

  return (
    <div role="dialog" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>
        {type === 'video' && <video src={src} controls autoPlay style={{ maxWidth: '100%' }} />}
        {type === 'audio' && <audio src={src} controls autoPlay />}
        {type === 'image' && <img src={src} alt={path} style={{ maxWidth: '100%' }} />}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
