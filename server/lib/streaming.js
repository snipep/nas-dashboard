const fs = require('fs');
const path = require('path');
const mime = require('mime-types');

function attachErrorHandler(stream, res) {
  stream.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('Error streaming file:', err);
    if (res.headersSent) {
      res.destroy();
    } else {
      res.status(500).json({ error: 'Failed to stream file' });
    }
  });
}

// A read stream piped into a response is NOT torn down automatically when the
// client goes away mid-transfer (a <video> element aborts the in-flight request
// on every seek). Without an explicit destroy the underlying file descriptor
// stays open forever and the process eventually hits EMFILE.
function pipeToResponse(stream, res) {
  attachErrorHandler(stream, res);
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

// Content-Disposition is a header value, so Node rejects any code point above
// U+00FF outright (a non-ASCII filename would throw synchronously -> 500), and
// a literal double quote would truncate the name at the browser. RFC 5987 gives
// us a sanitized ASCII fallback plus a UTF-8 encoded `filename*` for real clients.
function contentDispositionFor(rawName) {
  const asciiFallback = rawName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(rawName)}`;
}

function streamFile(req, res, absolutePath, { forceDownload = false } = {}) {
  const stat = fs.statSync(absolutePath);
  if (stat.isDirectory()) {
    return res.status(400).json({ error: 'Not a file' });
  }

  const contentType = mime.lookup(absolutePath) || 'application/octet-stream';
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  if (forceDownload) {
    res.setHeader('Content-Disposition', contentDispositionFor(path.basename(absolutePath)));
  }

  const match = range ? /bytes=(\d*)-(\d*)/.exec(range) : null;
  // Per RFC 7233 an unsatisfiable-to-parse Range header must be ignored (serve
  // the whole representation with 200), not turned into an error.
  const hasParsableRange = Boolean(match) && (match[1] !== '' || match[2] !== '');

  if (hasParsableRange) {
    const isSuffixRange = match[1] === '' && match[2] !== '';

    let start;
    let end;
    if (isSuffixRange) {
      const suffixLength = parseInt(match[2], 10);
      start = Math.max(0, stat.size - suffixLength);
      end = stat.size - 1;
    } else {
      start = match[1] ? parseInt(match[1], 10) : 0;
      end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stat.size) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);
    pipeToResponse(fs.createReadStream(absolutePath, { start, end }), res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', stat.size);
  pipeToResponse(fs.createReadStream(absolutePath), res);
}

module.exports = { streamFile, contentDispositionFor };
