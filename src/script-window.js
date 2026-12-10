const {
  BrowserWindow,
  ipcMain,
  clipboard,
  dialog,
  shell,
} = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createScriptInspector } = require("./script-inspector");
const { shortcutAction } = require("./shortcuts");
const {
  createScriptProjects,
  SOURCE_EXTENSIONS,
} = require("./script-projects");
function createScriptWindow({
  directory,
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
    revision = 0,
    localRequest = 0,
    localDocument = "";
  const inspector = createScriptInspector({ debugging, publish });
  const projects = createScriptProjects({
    directory,
    openExternal: (url) => shell.openExternal(url),
  });
  const tabs = () =>
    [...getTabs().values()].filter(
      (t) => (!t.kind || t.kind === "web") && !t.view.webContents.isDestroyed(),
    );
  function snapshot() {
    syncLocalDocument();
    return {
      revision: ++revision,
      selectedId,
      project: projects.project(pageOrigin()),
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
  function syncLocalDocument() {
    const key = `${selectedId}:${inspector.snapshot().generation}`;
    if (localDocument !== key) {
      localDocument = key;
      localRequest++;
      projects.invalidate();
    }
  }
  function pageOrigin() {
    try {
      const url = new URL(
        tabs()
          .find((t) => t.id === selectedId)
          ?.view.webContents.getURL(),
      );
      return /^https?:$/.test(url.protocol) ? url.origin : "";
    } catch {
      return "";
    }
  }
  function localContext(id) {
    syncLocalDocument();
    const origin = pageOrigin(),
      tabId = selectedId,
      owner = window;
    const state = inspector.snapshot(),
      file = id ? state.files.find((f) => f.id === id) : null;
    if (!origin)
      throw new Error("HTTP(S)のページが開かれたWebタブを選択してください。");
    if (id && !file) throw new Error("JavaScriptを選択し直してください。");
    const run = ++localRequest;
    const guard = () => {
      const current = inspector.snapshot();
      return (
        run === localRequest &&
        window === owner &&
        !owner.isDestroyed() &&
        selectedId === tabId &&
        pageOrigin() === origin &&
        current.generation === state.generation &&
        (!file ||
          current.files.some(
            (f) => f.id === file.id && f.requestId === file.requestId,
          ))
      );
    };
    return { origin, file, guard };
  }
  async function localCommand(action, p) {
    const context = localContext(
      action === "choose-project" || action === "clear-project" ? null : p.id,
    );
    const { origin, file, guard } = context;
    if (action === "choose-project") {
      const result = await dialog.showOpenDialog(window, {
        title: "このサイトのローカルプロジェクトを選択",
        defaultPath: projects.project(origin).root || undefined,
        properties: ["openDirectory"],
      });
      if (result.canceled || !guard()) return { canceled: true };
      await projects.setProject(origin, result.filePaths[0], guard);
      publish();
      return snapshot();
    }
    if (action === "clear-project") {
      projects.clearProject(origin);
      publish();
      return snapshot();
    }
    if (!file) throw new Error("JavaScriptを選択してください。");
    if (action === "local-find") return projects.find(origin, file.url, guard);
    if (action === "local-choose") {
      const root = projects.project(origin).root;
      if (!root)
        throw new Error("先にローカルプロジェクトを選択してください。");
      const result = await dialog.showOpenDialog(window, {
        title: `${file.name} に対応するローカルファイル`,
        defaultPath: root,
        properties: ["openFile"],
        filters: [
          { name: "JavaScript・ソースファイル", extensions: SOURCE_EXTENSIONS },
          { name: "すべてのファイル", extensions: ["*"] },
        ],
      });
      if (result.canceled || !guard()) return { canceled: true };
      return projects.link(origin, file.url, result.filePaths[0], guard);
    }
    return projects.open(origin, file.url, p.candidateId, guard);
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
        if (shortcutAction(input) === "find") {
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
      if (
        [
          "choose-project",
          "clear-project",
          "local-find",
          "local-choose",
          "local-open",
        ].includes(action)
      )
        return await localCommand(action, p);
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
