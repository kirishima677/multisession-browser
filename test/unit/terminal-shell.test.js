const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveShell } = require("../../src/terminal-shell");
const { windowChrome, platformName } = require("../../src/platform");
test("Linux shell resolution validates the configured shell and falls back without requiring zsh", () => {
  const executable = (p) =>
    ["/usr/bin/fish", "/bin/bash", "/bin/sh"].includes(p);
  assert.equal(
    resolveShell({ platform: "linux", env: {}, executable }),
    "/bin/bash",
  );
  assert.equal(
    resolveShell({
      platform: "linux",
      env: { SHELL: "/usr/bin/fish" },
      executable,
    }),
    "/usr/bin/fish",
  );
  assert.equal(
    resolveShell({
      platform: "linux",
      env: { SHELL: "/missing/zsh" },
      executable,
    }),
    "/bin/bash",
  );
  assert.equal(
    resolveShell({
      platform: "linux",
      env: { SHELL: "relative" },
      executable: (p) => p === "/bin/sh",
    }),
    "/bin/sh",
  );
  assert.throws(
    () => resolveShell({ platform: "linux", env: {}, executable: () => false }),
    /シェル/,
  );
});
test("Mac retains its titlebar settings while Linux uses the native frame", () => {
  assert.equal(windowChrome("darwin").titleBarStyle, "hiddenInset");
  assert.deepEqual(windowChrome("linux"), {});
  assert.equal(platformName("linux"), "Linux");
});
