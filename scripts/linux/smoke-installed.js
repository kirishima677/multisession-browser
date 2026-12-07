// Exercise the installed application without Playwright's Electron loader or mocks.
const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startTestServer } = require("../../test/helpers/test-server");
const { cookieDB } = require("../../test/helpers/test-tools");

async function until(read, description) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${description}`);
}
async function main() {
  assert.equal(process.platform, "linux");
  const executable = process.argv[2];
  assert.ok(
    executable && fs.existsSync(executable),
    "Pass the installed executable path",
  );
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "msb-installed-"));
  const server = await startTestServer();
  let child, browser;
  try {
    child = spawn(executable, ["--remote-debugging-port=0"], {
      env: {
        ...process.env,
        MSB_USER_DATA: directory,
        MSB_UPDATE_URL: `${server.baseURL}/test-update/latest`,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let endpoint = "",
      diagnostic = "";
    child.stderr.on("data", (data) => {
      diagnostic = (diagnostic + data.toString()).slice(-16000);
      endpoint =
        diagnostic.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1] ||
        endpoint;
    });
    const exited = once(child, "exit");
    await until(() => {
      if (child.exitCode !== null)
        throw new Error(`Application exited: ${diagnostic}`);
      return endpoint;
    }, "debugging endpoint");
    browser = await chromium.connectOverCDP(endpoint);
    const pages = () =>
      browser.contexts().flatMap((context) => context.pages());
    const shell = await until(
      () => pages().find((page) => page.url().endsWith("/src/index.html")),
      "main window",
    );
    await shell.waitForFunction(() => Boolean(window.browserAPI));
    const command = async (action, payload = {}) => {
      const result = await shell.evaluate(
        ([action, payload]) => browserAPI.invoke(action, payload),
        [action, payload],
      );
      assert.equal(result.error, undefined);
      return result;
    };
    const state = await command("state");
    assert.equal(state.appInfo.osName, "Linux");
    assert.equal(
      state.protection.persistentAllowed,
      true,
      JSON.stringify(state.protection),
    );
    const profile = state.sessions[0];
    await command("navigate", { url: `${server.baseURL}/script-page-a` });
    const site = await until(
      () => pages().find((page) => page.url().endsWith("/script-page-a")),
      "remote page",
    );
    await site.waitForFunction(() => window.moduleRole === "a");
    await site.evaluate(
      () => (document.cookie = "installed_login=fixture; Max-Age=3600; Path=/"),
    );
    await command("open-scripts");
    const viewer = await until(
      () => pages().find((page) => page.url().endsWith("/src/scripts.html")),
      "script viewer",
    );
    await viewer.waitForFunction(() => Boolean(window.scriptViewer));
    const files = await until(async () => {
      const snapshot = await viewer.evaluate(() =>
        scriptViewer.invoke("state"),
      );
      return snapshot.files.length === 2 ? snapshot.files : null;
    }, "loaded scripts");
    const source = await viewer.evaluate(
      (id) => scriptViewer.invoke("source", { id }),
      files.find((f) => f.name === "script-fixture.js").id,
    );
    assert.match(source.body, /source-search-marker/);
    await viewer.close();
    await command("create-terminal-tab", {
      sessionId: profile.id,
      terminal: { cwd: directory },
    });
    const terminal = await until(
      () => pages().find((page) => page.url().endsWith("/src/terminal.html")),
      "terminal tab",
    );
    await terminal.waitForFunction(() => Boolean(window.terminalAPI));
    const cli = await until(async () => {
      const value = await terminal.evaluate(() => terminalAPI.invoke("state"));
      return value.phase === "running" ? value : null;
    }, "native PTY");
    assert.ok(cli.pid > 1);
    await command("close-tab", { id: cli.id });
    const protocol = await browser.newBrowserCDPSession();
    const { processInfo } = await protocol.send("SystemInfo.getProcessInfo");
    const renderer = processInfo.find((p) => p.type === "renderer");
    assert.ok(renderer);
    const status = fs.readFileSync(`/proc/${renderer.id}/status`, "utf8");
    assert.match(status, /NoNewPrivs:\s+1/);
    const emulated = process.argv.includes("--emulated");
    const seccomp = /Seccomp:\s+2/.test(status);
    // QEMU user-mode cannot apply the guest architecture's seccomp filter.
    // This option only labels this smoke check; it adds no application flags.
    if (!emulated)
      assert.equal(seccomp, true, "Native renderer seccomp must be enabled");
    await shell.close();
    let exitTimer;
    try {
      await Promise.race([
        exited,
        new Promise(
          (_, reject) =>
            (exitTimer = setTimeout(
              () => reject(new Error("Application did not quit")),
              10000,
            )),
        ),
      ]);
    } finally {
      clearTimeout(exitTimer);
    }
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(cookieDB(directory, profile.id), {
      readOnly: true,
    });
    try {
      const cookie = db
        .prepare(
          "SELECT value, hex(substr(encrypted_value,1,3)) AS tag FROM cookies WHERE name='installed_login'",
        )
        .get();
      assert.equal(cookie.value, "");
      assert.equal(cookie.tag, "763131");
    } finally {
      db.close();
    }
    console.log(
      JSON.stringify({
        installed: true,
        arch: state.appInfo.arch,
        os: fs
          .readFileSync("/etc/os-release", "utf8")
          .match(/^PRETTY_NAME="(.*)"/m)?.[1],
        cookieEncryption: "v11",
        rendererSandbox: { noNewPrivileges: true, seccomp, emulated },
        scripts: files.length,
        terminal: true,
      }),
    );
  } finally {
    if (child && child.exitCode === null) child.kill("SIGTERM");
    if (browser) await browser.close();
    await server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
