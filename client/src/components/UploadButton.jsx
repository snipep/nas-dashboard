export default function UploadButton({ path, onUploaded, onError }) {
  async function handleChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch(`/api/files/upload?path=${encodeURIComponent(path)}`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });

      if (res.ok) {
        onUploaded();
      } else {
        const contentType = res.headers.get('content-type') || '';
        const data = contentType.includes('application/json') ? await res.json() : null;
        const message = (data && data.error) || `Upload failed with status ${res.status}`;
        if (onError) onError(message);
      }
    } catch (err) {
      if (onError) onError(err.message);
    }

    e.target.value = '';
  }

  return (
    <label>
      Upload
      <input type="file" onChange={handleChange} />
    </label>
  );
}
