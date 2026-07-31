// Runs before the test framework and before any module (including
// server/logger.js, which reads LOG_LEVEL at require time) is loaded.
// Keeps full pino JSON out of the Jest output unless explicitly overridden,
// e.g. `LOG_LEVEL=info npx jest`.
if (!process.env.LOG_LEVEL) {
  process.env.LOG_LEVEL = 'silent';
}
