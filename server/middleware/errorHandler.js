function createErrorHandler(logger) {
  return (err, req, res, next) => {
    logger.error({ err, path: req.path, method: req.method }, 'Unhandled request error');
    if (res.headersSent) {
      return next(err);
    }
    res.status(500).json({ error: 'Internal server error' });
  };
}

module.exports = { createErrorHandler };
