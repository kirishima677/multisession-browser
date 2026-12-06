const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createScriptInspector } = require("../../src/script-inspector");
const { createPageDebugging } = require("../../src/page-debugging");
const { MAX_SOURCE } = require("../../src/script-catalog");
function fixture(
  resourceContent = async () => ({
    content: "const marker = '日本語';",
    base64Encoded: false,
  }),
  timeoutMs = 5000,
) {
  const contents = new EventEmitter(),
    commands = [];
  contents.id = 3;
  contents.isDestroyed = () => false;
  contents.debugger = new EventEmitter();
  let attached = false;
  contents.debugger.isAttached = () => attached;
  contents.debugger.attach = () => (attached = true);
  contents.debugger.detach = () => {
    attached = false;
    contents.debugger.emit("detach");
  };
  contents.debugger.sendCommand = async (method, params) => {
    commands.push({ method, params });
    if (method === "Page.getResourceTree")
      return {
        frameTree: {
          frame: { id: "main" },
          resources: [{ type: "Script", url: "https://example.test/main.js" }],
        },
      };
    if (method === "Page.getResourceContent") return resourceContent();
    return {};
  };
  const inspector = createScriptInspector({
    debugging: createPageDebugging(),
    publish() {},
    timeoutMs,
  });
  return { contents, commands, inspector };
}
test("source inspection uses the page's loaded resource and caches only the selected source", async () => {
  const f = fixture();
  try {
    await f.inspector.watch(f.contents);
    const file = f.inspector.snapshot().files[0];
    const source = await f.inspector.read(file.id);
    assert.match(source.body, /日本語/);
    assert.deepEqual(await f.inspector.read(file.id), source);
    assert.equal(
      f.commands.filter((c) => c.method === "Page.getResourceContent").length,
      1,
    );
    f.contents.debugger.emit("message", {}, "Page.frameDetached", {
      frameId: "main",
    });
    await assert.rejects(() => f.inspector.read(file.id), /見つかりません/);
    await f.inspector.refresh();
    const refreshed = f.inspector.snapshot().files[0];
    f.contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    assert.equal(f.inspector.snapshot().files.length, 0);
    await assert.rejects(
      () => f.inspector.read(refreshed.id),
      /見つかりません/,
    );
  } finally {
    f.inspector.stop();
  }
  assert.equal(f.contents.listenerCount("did-finish-load"), 0);
  assert.equal(f.contents.debugger.isAttached(), false);
});

test("a missing page cache falls back to the captured response and failure explains how to retry", async () => {
  const f = fixture();
  const original = f.contents.debugger.sendCommand;
  let fail = false;
  f.contents.debugger.sendCommand = async (method, params) => {
    if (method === "Page.getResourceContent") throw new Error("evicted");
    if (method === "Network.getResponseBody") {
      if (fail) throw new Error("evicted");
      return {
        body: Buffer.from("const text = '日本語';").toString("base64"),
        base64Encoded: true,
      };
    }
    return original(method, params);
  };
  try {
    await f.inspector.watch(f.contents);
    const announce = (id, url) => {
      f.contents.debugger.emit("message", {}, "Network.requestWillBeSent", {
        requestId: id,
        type: "Script",
        frameId: "main",
        request: { url },
      });
      f.contents.debugger.emit("message", {}, "Network.loadingFinished", {
        requestId: id,
      });
      return f.inspector.snapshot().files.find((file) => file.url === url).id;
    };
    const id = announce("dynamic-1", "https://example.test/dynamic.js");
    assert.match((await f.inspector.read(id)).body, /日本語/);
    fail = true;
    const unavailable = announce(
      "dynamic-2",
      "https://example.test/unavailable.js",
    );
    await assert.rejects(() => f.inspector.read(unavailable), /再読み込み/);
  } finally {
    f.inspector.stop();
  }
});

test("an unresponsive renderer times out instead of holding the browser command open", async () => {
  const f = fixture(undefined, 20);
  const original = f.contents.debugger.sendCommand;
  f.contents.debugger.sendCommand = (method, params) =>
    method === "Page.getResourceTree"
      ? new Promise(() => {})
      : original(method, params);
  try {
    await f.inspector.watch(f.contents);
    assert.match(f.inspector.snapshot().error, /応答がありません/);
  } finally {
    f.inspector.stop();
  }
});
test("an in-flight source cannot be returned after navigation and oversized content is rejected", async () => {
  let resolve;
  const f = fixture(() => new Promise((done) => (resolve = done)));
  try {
    await f.inspector.watch(f.contents);
    const pending = f.inspector.read(f.inspector.snapshot().files[0].id);
    f.contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    resolve({ content: "old page source" });
    await assert.rejects(() => pending, /表示対象が変わりました/);
  } finally {
    f.inspector.stop();
  }
  const large = fixture(async () => ({ content: "x".repeat(MAX_SOURCE + 1) }));
  try {
    await large.inspector.watch(large.contents);
    await assert.rejects(
      () => large.inspector.read(large.inspector.snapshot().files[0].id),
      /2 MiB/,
    );
  } finally {
    large.inspector.stop();
  }
});
