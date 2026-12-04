// Tiny test runner for in-browser tests. Results end up in window.__results so a script
// (Selenium, the browser pane's JS tool ...) can read them.

export const assert = {
  ok(value, message = 'expected a truthy value') {
    if (!value) throw new Error(message);
  },
  equal(actual, expected, message = '') {
    if (actual !== expected) throw new Error(`${message} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`.trim());
  },
  deepEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error(`${message} expected ${b}, got ${a}`.trim());
  },
};

export function createRunner() {
  const queue = [];
  return {
    test(name, fn) {
      queue.push({ name, fn });
    },
    async run() {
      const results = [];
      for (const { name, fn } of queue) {
        try {
          await fn();
          results.push({ name, ok: true });
        } catch (err) {
          results.push({ name, ok: false, error: String((err && err.message) || err) });
        }
      }
      const failed = results.filter((r) => !r.ok);
      window.__results = { done: true, total: results.length, failed: failed.length, results };
      const out = document.getElementById('out');
      if (out) {
        out.textContent = results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '\n      ' + r.error}`).join('\n') +
          `\n\n${results.length - failed.length}/${results.length} passed`;
        document.title = failed.length ? 'FAIL' : 'PASS';
      }
      return window.__results;
    },
  };
}
