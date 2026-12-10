const { test, expect, command } = require("../helpers/electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { vscodeURL } = require("../../src/script-projects");
const {
  toolsPage,
  toolCommand,
  interceptClipboard,
} = require("../helpers/test-tools");
async function viewerPage(application) {
  await expect
    .poll(() =>
      application.windows().some((p) => p.url().endsWith("/src/scripts.html")),
    )
    .toBe(true);
  const page = application
    .windows()
    .find((p) => p.url().endsWith("/src/scripts.html"));
  await page.waitForFunction(() => Boolean(window.scriptViewer));
  await page.waitForLoadState();
  return page;
}
const viewerCommand = (page, action, payload = {}) =>
  page.evaluate(
    ([action, payload]) => window.scriptViewer.invoke(action, payload),
    [action, payload],
  );
async function addLazyScript(page) {
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/script-lazy.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      }),
  );
}

test("JavaScript local candidates open the selected file in VS Code and remember the project after restart", async ({
  browserHarness,
  testServer,
}, testInfo) => {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "msb-vscode-")),
  );
  const project = path.join(directory, "project # 日本語"),
    localFile = path.join(project, "src", "script-fixture.js");
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.mkdirSync(path.join(project, "other"));
  fs.writeFileSync(localFile, "// local, never overwrite");
  fs.writeFileSync(
    path.join(project, "other", "script-fixture.js"),
    "// other",
  );
  let application;
  try {
    let launched = await browserHarness.launch(directory);
    application = launched.application;
    await command(launched.shell, "navigate", {
      url: `${testServer.baseURL}/script-page-a`,
    });
    await browserHarness.site(application, "/script-page-a");
    await application.evaluate(({ dialog, shell }, project) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [project],
      });
      globalThis.editorURLs = [];
      shell.openExternal = async (url) => {
        globalThis.editorURLs.push(url);
      };
    }, project);
    await command(launched.shell, "open-scripts");
    let viewer = await viewerPage(application);
    await viewer.locator("#choose-project").click();
    await expect(viewer.locator("#project-path")).toHaveText(project);
    await viewer
      .locator(".file")
      .filter({ hasText: "script-fixture.js" })
      .click();
    await expect(viewer.locator("#local-file option")).toHaveCount(3);
    await expect(viewer.locator("#open-vscode")).toBeDisabled();
    expect(await application.evaluate(() => globalThis.editorURLs)).toEqual([]);
    await viewer
      .locator("#local-file")
      .selectOption({ label: path.join("src", "script-fixture.js") });
    const id = (await viewerCommand(viewer, "state")).files.find(
      (f) => f.name === "script-fixture.js",
    ).id;
    expect(
      (
        await viewerCommand(viewer, "local-open", {
          id,
          candidateId: localFile,
        })
      ).error,
    ).toContain("選択し直");
    await viewer.locator("#open-vscode").click();
    await expect(viewer.locator("#local-message")).toContainText(
      "VS Codeに渡しました",
    );
    expect(await application.evaluate(() => globalThis.editorURLs)).toEqual([
      vscodeURL(localFile),
    ]);
    expect(fs.readFileSync(localFile, "utf8")).toBe(
      "// local, never overwrite",
    );
    await viewer.screenshot({
      path: testInfo.outputPath("javascript-vscode.png"),
    });
    await application.close();
    application = null;
    launched = await browserHarness.launch(directory);
    application = launched.application;
    await command(launched.shell, "navigate", {
      url: `${testServer.baseURL}/script-page-a`,
    });
    await browserHarness.site(application, "/script-page-a");
    await command(launched.shell, "open-scripts");
    viewer = await viewerPage(application);
    await expect(viewer.locator("#project-path")).toHaveText(project);
    await viewer
      .locator(".file")
      .filter({ hasText: "script-fixture.js" })
      .click();
    await expect(viewer.locator("#local-file option")).toHaveCount(2);
    await expect(viewer.locator("#local-file option").last()).toHaveText(
      /src.*指定済み/,
    );
    await expect(viewer.locator("#open-vscode")).toBeEnabled();
    await viewer.locator("#clear-project").click();
    await expect(viewer.locator("#project-path")).toContainText(
      "フォルダを選択",
    );
    await expect(viewer.locator("#open-vscode")).toBeDisabled();
    expect(fs.readFileSync(localFile, "utf8")).toBe(
      "// local, never overwrite",
    );
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("JavaScript manual file mapping rejects outside paths and cancels dialogs after navigation", async ({
  browserHarness,
  testServer,
}) => {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "msb-vscode-manual-")),
  );
  const project = path.join(directory, "project"),
    source = path.join(project, "元コード #?.tsx"),
    outside = path.join(directory, "outside.js");
  fs.mkdirSync(project);
  fs.writeFileSync(source, "// original source");
  fs.writeFileSync(outside, "// outside project");
  let application;
  try {
    const launched = await browserHarness.launch(directory);
    application = launched.application;
    await command(launched.shell, "navigate", {
      url: `${testServer.baseURL}/script-page-a`,
    });
    await browserHarness.site(application, "/script-page-a");
    await application.evaluate(
      ({ dialog, shell }, files) => {
        globalThis.localDialogFile = files.project;
        globalThis.editorURLs = [];
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [globalThis.localDialogFile],
        });
        shell.openExternal = async (url) => {
          globalThis.editorURLs.push(url);
        };
      },
      { project },
    );
    await command(launched.shell, "open-scripts");
    const viewer = await viewerPage(application);
    await viewer.locator("#choose-project").click();
    await viewer.locator(".file").filter({ hasText: "script-module" }).click();
    await expect(viewer.locator("#local-message")).toContainText(
      "同名ファイルが見つかりません",
    );
    await application.evaluate(
      (_electron, file) => (globalThis.localDialogFile = file),
      outside,
    );
    await viewer.locator("#choose-local-file").click();
    await expect(viewer.locator("#viewer-error")).toContainText(
      "プロジェクト内",
    );
    expect(await application.evaluate(() => globalThis.editorURLs)).toEqual([]);
    await application.evaluate(
      (_electron, file) => (globalThis.localDialogFile = file),
      source,
    );
    await viewer.locator("#choose-local-file").click();
    await expect(viewer.locator("#local-file option").last()).toHaveText(
      /元コード.*指定済み/,
    );
    await application.evaluate(({ shell }) => {
      shell.openExternal = async () => {
        throw new Error("no VS Code handler");
      };
    });
    await viewer.locator("#open-vscode").click();
    await expect(viewer.locator("#viewer-error")).toContainText(
      "VS Codeを開けませんでした",
    );
    await application.evaluate(({ shell }) => {
      shell.openExternal = async (url) => {
        globalThis.editorURLs.push(url);
      };
    });
    await viewer.locator("#open-vscode").click();
    await expect(viewer.locator("#local-message")).toContainText(
      "VS Codeに渡しました",
    );
    expect(await application.evaluate(() => globalThis.editorURLs)).toEqual([
      vscodeURL(source),
    ]);
    await expect(viewer.locator("#viewer-error")).toBeHidden();
    const oldState = await viewerCommand(viewer, "state");
    const oldFile = oldState.files.find((f) => f.name === "script-module");
    const oldCandidate = await viewer.locator("#local-file").inputValue();
    await application.evaluate(({ dialog }) => {
      dialog.showOpenDialog = () =>
        new Promise((resolve) => {
          globalThis.resolveLocalDialog = resolve;
        });
    });
    await viewer.locator("#choose-local-file").click();
    await expect
      .poll(() =>
        application.evaluate(() => typeof globalThis.resolveLocalDialog),
      )
      .toBe("function");
    await command(launched.shell, "navigate", {
      url: `${testServer.baseURL}/empty-script-page`,
    });
    await expect(viewer.locator("#source-code")).toHaveValue("");
    await application.evaluate(
      (_electron, file) =>
        globalThis.resolveLocalDialog({ canceled: false, filePaths: [file] }),
      source,
    );
    await expect(viewer.locator("#open-vscode")).toBeDisabled();
    expect(
      (
        await viewerCommand(viewer, "local-open", {
          id: oldFile.id,
          candidateId: oldCandidate,
        })
      ).error,
    ).toContain("選択し直");
    expect(
      await application.evaluate(() => globalThis.editorURLs),
    ).toHaveLength(1);
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("JavaScript viewer lists already-loaded modules, shows code safely without replay and keeps the chosen tab fixed", async ({
  browserHarness,
  testServer,
}, testInfo) => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "msb-script-viewer-"),
  );
  let application;
  try {
    const launched = await browserHarness.launch(directory);
    application = launched.application;
    const shell = launched.shell,
      { baseURL } = testServer;
    await command(shell, "navigate", { url: `${baseURL}/script-page-a` });
    const pageA = await browserHarness.site(application, "/script-page-a");
    await pageA.waitForFunction(() => window.moduleRole === "a");
    const aID = (await command(shell, "state")).activeId;
    const hits = testServer.scriptHits;
    await shell.locator("#open-scripts").click();
    const viewer = await viewerPage(application);
    await expect(viewer.locator(".file")).toHaveCount(2);
    await expect(viewer.locator("#target-tab")).toHaveValue(aID);
    await viewer
      .locator(".file")
      .filter({ hasText: "script-fixture.js" })
      .click();
    await expect(viewer.locator("#source-code")).toHaveValue(
      /globalThis.scriptRole = 'a'/,
    );
    expect(await viewer.locator("#source-code").isEditable()).toBe(false);
    expect(await viewer.evaluate(() => window.viewerInjected)).toBeUndefined();
    expect(await pageA.evaluate(() => window.scriptViewer)).toBeUndefined();
    await viewer.locator("#code-query").fill("source-search-marker");
    await viewer.locator("#source-code").focus();
    await application.evaluate(({ webContents }) => {
      const contents = webContents
        .getAllWebContents()
        .find((c) => c.getURL().endsWith("/src/scripts.html"));
      contents.focus();
      for (const type of ["keyDown", "keyUp"])
        contents.sendInputEvent({
          type,
          keyCode: "F",
          modifiers: [process.platform === "darwin" ? "meta" : "control"],
        });
    });
    await expect(viewer.locator("#code-query")).toBeFocused();
    await expect(viewer.locator("#match-count")).toHaveText("1 / 1");
    expect(
      await viewer
        .locator("#source-code")
        .evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
    ).toBe("source-search-marker");
    await interceptClipboard(application);
    await viewer.locator("#copy-url").click();
    expect(await application.evaluate(() => globalThis.testClipboard)).toBe(
      `${baseURL}/script-fixture.js?role=a`,
    );
    await viewer.locator("#copy-source").click();
    expect(
      await application.evaluate(() => globalThis.testClipboard),
    ).toContain("日本語");
    await viewer.locator("#file-filter").fill("script-module");
    await expect(viewer.locator(".file")).toHaveCount(1);
    await viewer.locator(".file").click();
    await expect(viewer.locator("#source-code")).toHaveValue(
      /export const role = 'a'/,
    );
    expect(testServer.scriptHits).toBe(hits);
    await viewer.locator("#file-filter").fill("");
    const state = await command(shell, "state");
    await command(shell, "create-tab", {
      sessionId: state.sessions[1].id,
      url: `${baseURL}/script-page-b`,
    });
    const pageB = await browserHarness.site(application, "/script-page-b");
    await pageB.waitForFunction(() => window.moduleRole === "b");
    const bID = (await command(shell, "state")).activeId;
    await expect(viewer.locator("#target-tab")).toHaveValue(aID);
    await expect(viewer.locator("#source-code")).toHaveValue(
      /export const role = 'a'/,
    );
    await viewer.locator("#target-tab").selectOption(bID);
    await expect(viewer.locator(".file")).toHaveCount(2);
    await viewer
      .locator(".file")
      .filter({ hasText: "script-fixture.js" })
      .click();
    await expect(viewer.locator("#source-code")).toHaveValue(
      /globalThis.scriptRole = 'b'/,
    );
    await command(shell, "create-api-tab", { sessionId: state.sessions[0].id });
    await expect(viewer.locator("#target-tab option")).toHaveCount(3);
    await command(shell, "close-tab", { id: bID });
    await expect(viewer.locator("#viewer-error")).toContainText(
      "閉じられました",
    );
    await expect(viewer.locator("#source-code")).toHaveValue("");
    await viewer.locator("#target-tab").selectOption(aID);
    await expect(viewer.locator(".file")).toHaveCount(2);
    await viewer
      .locator(".file")
      .filter({ hasText: "script-fixture.js" })
      .click();
    await expect(viewer.locator("#source-code")).toHaveValue(
      /source-search-marker/,
    );
    await viewer.screenshot({
      path: testInfo.outputPath("javascript-viewer.png"),
    });
    await viewer.close();
    await expect
      .poll(() =>
        application.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((c) => c.getURL().endsWith("/script-page-a"))
            ?.debugger.isAttached(),
        ),
      )
      .toBe(false);
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("JavaScript viewer shares capture and DevTools, observes dynamic scripts and discards sources on navigation", async ({
  browserHarness,
  testServer,
}) => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "msb-shared-inspection-"),
  );
  let application;
  try {
    const launched = await browserHarness.launch(directory);
    application = launched.application;
    const shell = launched.shell,
      { baseURL } = testServer;
    await command(shell, "navigate", { url: `${baseURL}/script-page-a` });
    const page = await browserHarness.site(application, "/script-page-a");
    await page.waitForFunction(() => window.moduleRole === "a");
    await command(shell, "open-test-tools", { page: "network" });
    const tools = await toolsPage(application);
    await toolCommand(tools, "recording", { enabled: true });
    await command(shell, "open-scripts");
    let viewer = await viewerPage(application);
    await expect(viewer.locator(".file")).toHaveCount(2);
    await command(shell, "devtools");
    await page.evaluate(() =>
      fetch("/response-data?text=shared-viewer").then((r) => r.json()),
    );
    await expect
      .poll(
        async () =>
          (await toolCommand(tools, "search", { query: "shared-viewer" }))
            .total,
      )
      .toBe(1);
    await toolCommand(tools, "recording", { enabled: false });
    await addLazyScript(page);
    await expect(viewer.locator(".file")).toHaveCount(3);
    await viewer.locator(".file").filter({ hasText: "script-lazy.js" }).click();
    await expect(viewer.locator("#source-code")).toHaveValue(
      /globalThis.scriptRole = 'lazy'/,
    );
    await toolCommand(tools, "recording", { enabled: true });
    await viewer.close();
    await page.evaluate(() =>
      fetch("/response-data?text=viewer-closed-capture-active").then((r) =>
        r.json(),
      ),
    );
    await expect
      .poll(
        async () =>
          (
            await toolCommand(tools, "search", {
              query: "viewer-closed-capture-active",
            })
          ).total,
      )
      .toBe(1);
    await command(shell, "open-scripts");
    viewer = await viewerPage(application);
    await expect(viewer.locator(".file")).toHaveCount(3);
    const oldID = (await viewerCommand(viewer, "state")).files[0].id;
    await viewer.locator(".file").first().click();
    await expect(viewer.locator("#copy-source")).toBeEnabled();
    await command(shell, "navigate", { url: `${baseURL}/empty-script-page` });
    await browserHarness.site(application, "/empty-script-page");
    await expect(viewer.locator(".file")).toHaveCount(0);
    await expect(viewer.locator("#source-code")).toHaveValue("");
    expect(
      (await viewerCommand(viewer, "source", { id: oldID })).error,
    ).toContain("見つかりません");
  } finally {
    if (application) await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
