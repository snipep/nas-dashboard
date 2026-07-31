export default function UploadButton({ path, onUploaded }) {
  async function handleChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`/api/files/upload?path=${encodeURIComponent(path)}`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });

    if (res.ok) {
      onUploaded();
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
