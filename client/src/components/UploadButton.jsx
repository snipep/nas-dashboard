import { useState } from 'react';

// fetch() cannot report upload progress, and a NAS upload is typically a
// multi-gigabyte video, so this one request uses XMLHttpRequest purely for its
// upload.onprogress events.
function uploadWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;

    if (xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = `Upload failed with status ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (parsed && parsed.error) message = parsed.error;
      } catch {
        // Non-JSON error body - keep the status-based message.
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.onabort = () => reject(new Error('Upload aborted'));

    xhr.send(formData);
  });
}

export default function UploadButton({ path, onUploaded, onError }) {
  const [progress, setProgress] = useState(null);

  async function handleChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    setProgress(0);
    try {
      await uploadWithProgress(
        `/api/files/upload?path=${encodeURIComponent(path)}`,
        formData,
        setProgress
      );
      onUploaded();
    } catch (err) {
      if (onError) onError(err.message);
    } finally {
      setProgress(null);
    }

    e.target.value = '';
  }

  return (
    <span className="upload-control">
      <label>
        Upload
        <input type="file" onChange={handleChange} />
      </label>
      {progress !== null && <span role="status">Uploading... {progress}%</span>}
    </span>
  );
}
