const fs = require('fs');
const path = require('path');
const mime = require('mime-types');

function streamFile(req, res, absolutePath, { forceDownload = false } = {}) {
  const stat = fs.statSync(absolutePath);
  const contentType = mime.lookup(absolutePath) || 'application/octet-stream';
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  if (forceDownload) {
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(absolutePath)}"`);
  }

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stat.size) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);
    fs.createReadStream(absolutePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(absolutePath).pipe(res);
}

module.exports = { streamFile };
