const {
  createScriptCatalog,
  MAX_SOURCE,
  MAX_SCRIPTS,
} = require("./script-catalog");
function createScriptInspector({ debugging, publish, timeoutMs = 5000 }) {
  const catalog = createScriptCatalog();
  let contents,
    lease,
    listeners = [],
    requests = new Map();
  let generation = 0,
    readRevision = 0,
    source,
    error = "",
    notification;
  function changed() {
    clearTimeout(notification);
    notification = setTimeout(publish, 80);
    notification.unref();
  }
  function reset() {
    generation++;
    readRevision++;
    source = null;
    requests.clear();
    catalog.clear();
    changed();
  }
  function listen(emitter, name, handler) {
    emitter.on(name, handler);
    listeners.push(() => emitter.removeListener(name, handler));
  }
  async function send(connection, method, params) {
    let timer;
    try {
      return await Promise.race([
        connection.sendCommand(method, params),
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  "対象ページから応答がありません。対象タブを確認して一覧を更新してください。",
                ),
              ),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function refresh() {
    if (!contents || contents.isDestroyed()) return;
    const run = generation,
      target = contents;
    try {
      if (!lease?.attached) {
        lease?.release();
        lease = debugging.acquire(target);
      }
      const connection = lease;
      await send(connection, "Page.enable");
      await send(connection, "Network.enable", {
        maxTotalBufferSize: 5 * MAX_SOURCE,
        maxResourceBufferSize: MAX_SOURCE,
        maxPostDataSize: 0,
      });
      const { frameTree } = await send(connection, "Page.getResourceTree");
      if (generation !== run || contents !== target || connection !== lease)
        return;
      catalog.addTree(frameTree);
      error = "";
    } catch (e) {
      if (generation === run && contents === target) error = e.message;
    }
    changed();
  }
  function message(_event, method, p) {
    if (!lease?.attached) return;
    if (method === "Network.requestWillBeSent") {
      const previous = requests.get(p.requestId);
      if (previous && p.redirectResponse) previous.state = "redirected";
      const entry = catalog.put({
        type: p.type,
        url: p.request.url,
        frameId: p.frameId,
        requestId: p.requestId,
        state: "loading",
      });
      if (entry) {
        if (source?.id === entry.id) {
          source = null;
          readRevision++;
        }
        if (requests.size >= MAX_SCRIPTS)
          requests.delete(requests.keys().next().value);
        requests.set(p.requestId, entry);
      } else return;
    } else if (method === "Network.responseReceived") {
      const entry = requests.get(p.requestId);
      if (!entry || entry.requestId !== p.requestId) return;
      entry.status = p.response.status;
    } else if (
      method === "Network.loadingFinished" ||
      method === "Network.loadingFailed"
    ) {
      const entry = requests.get(p.requestId);
      requests.delete(p.requestId);
      if (entry && entry.requestId === p.requestId) {
        entry.state =
          method === "Network.loadingFinished" && !(entry.status >= 400)
            ? "loaded"
            : "failed";
        entry.note = p.errorText || "";
      } else return;
    } else if (
      method === "Page.frameDetached" ||
      (method === "Page.frameNavigated" && p.frame.parentId)
    ) {
      catalog.removeFrame(p.frameId || p.frame.id);
      if (source && !catalog.get(source.id)) {
        source = null;
        readRevision++;
      }
    } else return;
    changed();
  }
  function stop() {
    for (const remove of listeners) remove();
    listeners = [];
    lease?.release();
    lease = null;
    contents = null;
    error = "";
    reset();
    clearTimeout(notification);
  }
  async function watch(target) {
    stop();
    contents = target;
    listen(target.debugger, "message", message);
    listen(target.debugger, "detach", () => {
      lease?.release();
      lease = null;
      reset();
      error = "タブへの接続が切断されました。一覧を更新してください。";
      changed();
    });
    listen(target, "did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) reset();
    });
    listen(target, "did-finish-load", refresh);
    listen(target, "devtools-closed", refresh);
    listen(target, "destroyed", () => {
      stop();
      error = "対象のタブは閉じられました。別のタブを選択してください。";
      changed();
    });
    await refresh();
  }
  async function read(id) {
    const entry = catalog.get(id),
      target = contents,
      connection = lease;
    if (
      entry &&
      connection?.attached &&
      source?.id === id &&
      source.requestId === entry.requestId
    )
      return source;
    if (!entry || !connection?.attached)
      throw new Error("ファイルが見つかりません。一覧を更新してください。");
    if (entry.state !== "loaded")
      throw new Error("読み込みが完了したファイルを選択してください。");
    if (entry.contentSize > MAX_SOURCE)
      throw new Error(
        "本文は2 MiBまで表示できます。このファイルは上限を超えています。",
      );
    const run = generation,
      revision = ++readRevision,
      requestId = entry.requestId;
    source = null;
    let result;
    try {
      result = await send(connection, "Page.getResourceContent", {
        frameId: entry.frameId,
        url: entry.url,
      });
    } catch {
      if (requestId) {
        try {
          result = await send(connection, "Network.getResponseBody", {
            requestId,
          });
        } catch {}
      }
      if (!result)
        throw new Error(
          "本文を取得できませんでした。対象タブを再読み込みしてから選択してください。",
        );
    }
    if (
      run !== generation ||
      revision !== readRevision ||
      target !== contents ||
      catalog.get(id) !== entry ||
      requestId !== entry.requestId
    )
      throw new Error(
        "表示対象が変わりました。ファイルを選択し直してください。",
      );
    const body = result.base64Encoded
      ? Buffer.from(result.content ?? result.body, "base64").toString("utf8")
      : (result.content ?? result.body);
    if (typeof body !== "string")
      throw new Error("JavaScriptの本文を取得できませんでした。");
    if (Buffer.byteLength(body) > MAX_SOURCE)
      throw new Error(
        "本文は2 MiBまで表示できます。このファイルは上限を超えています。",
      );
    source = {
      id,
      body,
      bytes: Buffer.byteLength(body),
      generation,
      requestId,
    };
    return source;
  }
  return {
    watch,
    refresh,
    read,
    stop,
    snapshot: () => ({
      generation,
      files: catalog.list(),
      limited: catalog.limited(),
      error,
    }),
  };
}
module.exports = { createScriptInspector };
