const { test, expect, command } = require("../helpers/electron");
const { cliPage, typeCLI, terminalText } = require("../helpers/terminal");
const { toolsPage, toolCommand, cookieDB } = require("../helpers/test-tools");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
test.skip(process.platform !== "linux", "Linux desktop behavior");

test("Linux terminal receives shell Ctrl keys and uses Ctrl+Shift+W to close its tab", async ({
  browserHarness,
}) => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "msb-linux-terminal-"),
  );
  let application;
  try {
    const launched = await browserHarness.launch(directory, {
      env: { SHELL: "" },
    });
    application = launched.application;
    const shell = launched.shell;
    const state = await command(shell, "state");
    expect(state.appInfo.osName).toBe("Linux");
    expect(state.appInfo.shortcuts.devtools).toBe("Ctrl+Shift+I");
    await command(shell, "create-terminal-tab", {
      sessionId: state.sessions[0].id,
      terminal: { cwd: directory },
    });
    const cli = await cliPage(application);
    await expect
      .poll(
        async () =>
          (await cli.evaluate(() => terminalAPI.invoke("state"))).phase,
      )
      .toBe("running");
    expect((await cli.evaluate(() => terminalAPI.invoke("state"))).shell).toBe(
      "/bin/bash",
    );
    await typeCLI(
      cli,
      `python3 -c "import os,tty,termios; old=termios.tcgetattr(0); tty.setraw(0); print('PTY_'+'CONTROL_READY',flush=True); data=b''; exec('while len(data)<7: data+=os.read(0,7-len(data))'); termios.tcsetattr(0,termios.TCSANOW,old); print('CONTROL_'+'BYTES:'+data.hex(),flush=True)"`,
    );
    await expect.poll(() => terminalText(cli)).toContain("PTY_CONTROL_READY");
    await application.evaluate(({ webContents }) => {
      const contents = webContents
        .getAllWebContents()
        .find((c) => c.getURL().endsWith("/src/terminal.html"));
      contents.focus();
      for (const keyCode of ["R", "L", "D", "F", "P", "H", "C"])
        for (const type of ["keyDown", "keyUp"])
          contents.sendInputEvent({ type, keyCode, modifiers: ["control"] });
    });
    await expect
      .poll(() => terminalText(cli))
      .toContain("CONTROL_BYTES:120c0406100803");
    await application.evaluate(({ webContents }) => {
      const contents = webContents
        .getAllWebContents()
        .find((c) => c.getURL().endsWith("/src/terminal.html"));
      for (const type of ["keyDown", "keyUp"])
        contents.sendInputEvent({
          type,
          keyCode: "W",
          modifiers: ["control", "shift"],
        });
    });
    await expect
      .poll(
        async () =>
          (await command(shell, "state")).tabs.filter(
            (t) => t.kind === "terminal",
          ).length,
      )
      .toBe(0);
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("Linux uses the real Secret Service key and preserves encrypted profiles when that service is absent", async ({
  browserHarness,
  testServer,
}) => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "msb-linux-storage-"),
  );
  let application;
  try {
    let launched = await browserHarness.launch(directory);
    application = launched.application;
    let shell = launched.shell;
    const state = await command(shell, "state");
    expect(state.protection.persistentAllowed).toBe(true);
    const profile = state.sessions[0];
    await command(shell, "navigate", {
      url: `${testServer.baseURL}/linux-login`,
    });
    const page = await browserHarness.site(application, "/linux-login");
    await page.evaluate(
      () =>
        (document.cookie =
          "linux_login=fixture-account; Path=/; Max-Age=86400"),
    );
    await command(shell, "open-test-tools", { page: "auth" });
    const tools = await toolsPage(application);
    await toolCommand(tools, "auth-manual", {
      sessionId: profile.id,
      url: testServer.baseURL,
      name: "jwt",
      value: "linux-token-fixture",
      save: true,
    });
    await application.close();
    application = null;
    const vaultPath = path.join(directory, "tokens.enc.json");
    const original = fs.readFileSync(vaultPath);
    expect(
      Buffer.from(JSON.parse(original).data, "base64")
        .subarray(0, 3)
        .toString(),
    ).toBe("v11");
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(cookieDB(directory, profile.id), {
      readOnly: true,
    });
    try {
      const row = db
        .prepare(
          "SELECT value, hex(substr(encrypted_value,1,3)) AS tag FROM cookies WHERE name='linux_login'",
        )
        .get();
      expect(row.value).toBe("");
      expect(row.tag).toBe("763131");
    } finally {
      db.close();
    }
    launched = await browserHarness.launch(directory, {
      env: { DBUS_SESSION_BUS_ADDRESS: `unix:path=${directory}/missing-bus` },
    });
    application = launched.application;
    shell = launched.shell;
    const unavailable = await command(shell, "state");
    expect(unavailable.protection.persistentAllowed).toBe(false);
    expect(unavailable.protection.vaultLocked).toBe(true);
    expect(fs.readFileSync(vaultPath)).toEqual(original);
    await command(shell, "navigate", {
      url: `${testServer.baseURL}/linux-without-keyring`,
    });
    const temporary = await browserHarness.site(
      application,
      "/linux-without-keyring",
    );
    expect(await temporary.evaluate(() => document.cookie)).not.toContain(
      "linux_login",
    );
    await application.close();
    application = null;
    expect(fs.readFileSync(vaultPath)).toEqual(original);
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
