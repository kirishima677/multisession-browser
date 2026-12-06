const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createScriptCatalog,
  MAX_SCRIPTS,
} = require("../../src/script-catalog");
test("script inventory includes extensionless modules and frame scripts without treating filenames as resource types", () => {
  const catalog = createScriptCatalog();
  catalog.addTree({
    frame: { id: "main" },
    resources: [
      { type: "Script", url: "https://example.test/module?version=1" },
      { type: "Image", url: "https://example.test/image.js" },
      { type: "Script", url: "data:text/javascript,secret" },
    ],
    childFrames: [
      {
        frame: { id: "child" },
        resources: [{ type: "Script", url: "https://cdn.test/bundle.js" }],
      },
    ],
  });
  assert.equal(catalog.list().length, 2);
  const module = catalog.list()[0];
  catalog.put({
    type: "Script",
    frameId: "main",
    url: module.url,
    state: "loading",
  });
  assert.equal(catalog.list().length, 2);
  assert.equal(catalog.get(module.id).state, "loading");
  catalog.removeFrame("child");
  assert.equal(catalog.list().length, 1);
  catalog.clear();
  const next = catalog.put({ type: "Script", url: module.url });
  assert.notEqual(next.id, module.id);
});
test("script metadata has a bounded inventory and rejects invalid URLs", () => {
  const catalog = createScriptCatalog();
  assert.equal(catalog.put({ type: "Script", url: "https://[bad" }), null);
  for (let i = 0; i < MAX_SCRIPTS + 2; i++)
    catalog.put({ type: "Script", url: `https://example.test/${i}.js` });
  assert.equal(catalog.list().length, MAX_SCRIPTS);
  assert.equal(catalog.limited(), true);
});
