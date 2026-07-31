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
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(absolutePath)}"`);
  }

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const isSuffixRange = match && match[1] === '' && match[2] !== '';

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
    const stream = fs.createReadStream(absolutePath, { start, end });
    attachErrorHandler(stream, res);
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', stat.size);
  const stream = fs.createReadStream(absolutePath);
  attachErrorHandler(stream, res);
  stream.pipe(res);
}

module.exports = { streamFile };
