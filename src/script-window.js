const { BrowserWindow, ipcMain, clipboard } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createScriptInspector } = require("./script-inspector");
function createScriptWindow({
  getTabs,
  getSessions,
  debugging,
  activateSource,
  securePreferences,
  installContextMenu,
}) {
  const file = path.join(__dirname, "scripts.html"),
    url = pathToFileURL(file).href;
  let window,
    selectedId = "",
    revision = 0;
  const inspector = createScriptInspector({ debugging, publish });
  const tabs = () =>
    [...getTabs().values()].filter(
      (t) => (!t.kind || t.kind === "web") && !t.view.webContents.isDestroyed(),
    );
  function snapshot() {
    return {
      revision: ++revision,
      selectedId,
      tabs: tabs().map((t) => ({
        id: t.id,
        title: t.view.webContents.getTitle() || t.title || "新しいタブ",
        url: t.view.webContents.getURL(),
        sessionName:
          getSessions().find((s) => s.id === t.sessionId)?.name || "セッション",
        color:
          getSessions().find((s) => s.id === t.sessionId)?.color || "#6875ff",
      })),
      ...inspector.snapshot(),
    };
  }
  function publish() {
    if (window && !window.isDestroyed())
      window.webContents.send("scripts:state", snapshot());
  }
  async function select(id) {
    const t = tabs().find((t) => t.id === id);
    if (!t) throw new Error("Webタブが見つかりません。");
    selectedId = id;
    await inspector.watch(t.view.webContents);
    publish();
  }
  async function open(id) {
    if (!window || window.isDestroyed()) {
      window = new BrowserWindow({
        width: 1220,
        height: 820,
        minWidth: 850,
        minHeight: 560,
        title: "JavaScript一覧 — Multisession Browser",
        backgroundColor: "#f5f7fb",
        webPreferences: {
          ...securePreferences,
          preload: path.join(__dirname, "scripts-preload.js"),
        },
      });
      window.webContents.on("will-navigate", (e) => e.preventDefault());
      window.webContents.on("will-redirect", (e) => e.preventDefault());
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-attach-webview", (e) => e.preventDefault());
      window.webContents.on("before-input-event", (event, input) => {
        const modifier =
          process.platform === "darwin" ? input.meta : input.control;
        if (
          input.type === "keyDown" &&
          modifier &&
          !input.alt &&
          !input.shift &&
          input.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          window.webContents.send("scripts:find");
        }
      });
      installContextMenu(window.webContents);
      window.webContents.on("did-finish-load", publish);
      window.on("closed", () => {
        window = null;
        selectedId = "";
        inspector.stop();
      });
      window.loadFile(file);
    }
    window.show();
    window.focus();
    const target =
      tabs().find((t) => t.id === id) ||
      tabs().find((t) => t.id === selectedId) ||
      tabs()[0];
    if (
      target &&
      (selectedId !== target.id || !inspector.snapshot().files.length)
    )
      await select(target.id);
    publish();
  }
  ipcMain.handle("scripts:command", async (event, action, p = {}) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== url
    )
      throw new Error("許可されていないJavaScript閲覧操作です。");
    try {
      if (!p || typeof p !== "object")
        throw new Error("操作の形式が不正です。");
      if (action === "state") return snapshot();
      if (action === "select-tab") await select(p.id);
      else if (action === "refresh") await inspector.refresh();
      else if (action === "source") return await inspector.read(p.id);
      else if (action === "copy-source") {
        const source = await inspector.read(p.id);
        clipboard.writeText(source.body);
        return { copied: true };
      } else if (action === "copy-url") {
        const entry = inspector.snapshot().files.find((f) => f.id === p.id);
        if (!entry) throw new Error("ファイルが見つかりません。");
        clipboard.writeText(entry.url);
        return { copied: true };
      } else if (action === "activate-source") {
        const t = tabs().find((t) => t.id === selectedId);
        if (!t) throw new Error("対象のタブは閉じられました。");
        activateSource({ tabId: t.id, contentsId: t.view.webContents.id });
      } else throw new Error("未対応のJavaScript閲覧操作です。");
      return snapshot();
    } catch (error) {
      return { error: error.message };
    }
  });
  return { open, publish, close: () => window?.close() };
}
module.exports = { createScriptWindow };
