const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
test("packaging enables Cookie encryption on the real platform-specific executable name", async () => {
  const calls = [],
    module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, "../../scripts/secure-build.js"),
      "utf8",
    ),
    {
      module,
      require(name) {
        if (name === "node:path") return path;
        if (name === "@electron/fuses")
          return {
            flipFuses: async (target, options) =>
              calls.push({ target, enabled: options.encryption }),
            FuseVersion: { V1: 1 },
            FuseV1Options: { EnableCookieEncryption: "encryption" },
          };
        throw new Error(name);
      },
    },
  );
  for (const [platform, expected] of [
    ["linux", "multisession-browser"],
    ["darwin", "Multisession Browser.app"],
    ["win32", "Multisession Browser.exe"],
  ]) {
    await module.exports({
      electronPlatformName: platform,
      appOutDir: "/output",
      packager: {
        executableName: "multisession-browser",
        appInfo: { productFilename: "Multisession Browser" },
      },
    });
    assert.deepEqual(calls.at(-1), {
      target: path.join("/output", expected),
      enabled: true,
    });
  }
});
