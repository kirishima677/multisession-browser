const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createPageDebugging } = require("../../src/page-debugging");
function page() {
  const contents = new EventEmitter();
  contents.id = 1;
  contents.isDestroyed = () => false;
  const debuggerAPI = new EventEmitter();
  let attached = false,
    attaches = 0,
    detaches = 0;
  debuggerAPI.isAttached = () => attached;
  debuggerAPI.attach = () => {
    attached = true;
    attaches++;
  };
  debuggerAPI.detach = () => {
    attached = false;
    detaches++;
    debuggerAPI.emit("detach");
  };
  debuggerAPI.sendCommand = async (method) => ({ method });
  contents.debugger = debuggerAPI;
  return { contents, counts: () => ({ attaches, detaches }) };
}
test("page tools share one connection and detach only after the final release", async () => {
  const f = page(),
    debugging = createPageDebugging();
  const capture = debugging.acquire(f.contents),
    viewer = debugging.acquire(f.contents);
  assert.deepEqual(f.counts(), { attaches: 1, detaches: 0 });
  capture.release();
  capture.release();
  assert.equal(capture.attached, false);
  assert.equal(viewer.attached, true);
  assert.deepEqual(await viewer.sendCommand("Page.getResourceTree"), {
    method: "Page.getResourceTree",
  });
  viewer.release();
  assert.deepEqual(f.counts(), { attaches: 1, detaches: 1 });
  assert.equal(f.contents.debugger.listenerCount("detach"), 0);
  assert.equal(f.contents.listenerCount("destroyed"), 0);
});
test("a detached lease cannot send or disconnect a newer connection", async () => {
  const f = page(),
    debugging = createPageDebugging();
  const old = debugging.acquire(f.contents);
  f.contents.debugger.detach();
  const current = debugging.acquire(f.contents);
  old.release();
  assert.equal(current.attached, true);
  await assert.rejects(() => old.sendCommand("Page.enable"), /切断/);
  current.release();
  assert.deepEqual(f.counts(), { attaches: 2, detaches: 2 });
});
test("tools do not take over an existing foreign debugger connection", () => {
  const f = page();
  f.contents.debugger.attach();
  assert.throws(
    () => createPageDebugging().acquire(f.contents),
    /別のデバッグ接続/,
  );
  assert.equal(f.contents.debugger.isAttached(), true);
  assert.deepEqual(f.counts(), { attaches: 1, detaches: 0 });
});
