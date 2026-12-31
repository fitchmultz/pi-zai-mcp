/**
 * Snapshots process.env and applies overrides in place so Node's native OS environment proxy stays intact for child processes.
 * @param {import("node:test").TestContext | AsyncDisposableStack} cleanup
 * @param {Readonly<Record<string, string | undefined>>} [overrides]
 * @returns {void}
 */
export function isolateEnv(cleanup, overrides = {}) {
  /** @type {Map<string, string>} */
  const saved = new Map();
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      saved.set(key, value);
    }
  }
  const restore = () => {
    for (const key of Object.keys(process.env)) {
      if (!saved.has(key)) {
        delete process.env[key];
      }
    }
    for (const [key, value] of saved) {
      if (process.env[key] !== value) {
        process.env[key] = value;
      }
    }
  };
  if (cleanup instanceof AsyncDisposableStack) {
    cleanup.defer(restore);
  } else {
    cleanup.after(restore);
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
