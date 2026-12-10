const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {
  createScriptProjects,
  resourceKey,
  vscodeURL,
} = require("../../src/script-projects");
const ORIGIN = "http://localhost:5173";
function fixture(options = {}) {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "msb-local-sources-")),
  );
  const root = path.join(directory, "プロジェクト # test"),
    data = path.join(directory, "data"),
    opened = [];
  fs.mkdirSync(root);
  fs.mkdirSync(data);
  function file(relative, content = "// local source") {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  }
  const settings = {
    directory: data,
    openExternal: async (url) => opened.push(url),
    ...options,
  };
  return {
    directory,
    root,
    data,
    file,
    opened,
    settings,
    manager: createScriptProjects(settings),
    close: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
}
test("VS Code handoff encodes local paths and resource associations omit query credentials", () => {
  assert.equal(
    resourceKey("https://site.test/app.js?token=secret#hash"),
    "https://site.test/app.js",
  );
  for (const value of [
    "file:///tmp/a.js",
    "vscode://settings/x",
    "https://user:password@site.test/a.js",
  ])
    assert.throws(() => resourceKey(value));
  const file = path.resolve("/tmp", "日本語 # ? % &.js");
  const url = new URL(vscodeURL(file));
  assert.equal(url.protocol, "vscode:");
  assert.equal(url.host, "file");
  assert.equal(decodeURIComponent(url.pathname), file);
  assert.equal(url.search, "");
  assert.equal(url.hash, "");
  assert.throws(() => vscodeURL("relative.js"));
});
test("local matching ranks URL path suffixes, excludes dependency folders and never opens a candidate automatically", async () => {
  const f = fixture();
  try {
    f.file("src/components/main.js");
    f.file("other/main.js");
    f.file("node_modules/dependency/main.js");
    f.file(".git/main.js");
    await f.manager.setProject(ORIGIN, f.root);
    const result = await f.manager.find(
      ORIGIN,
      `${ORIGIN}/src/components/main.js?v=1`,
    );
    assert.deepEqual(
      result.candidates.map((c) => c.relative),
      [
        path.join("src", "components", "main.js"),
        path.join("other", "main.js"),
      ],
    );
    assert.equal(f.opened.length, 0);
    assert.equal(
      (await f.manager.find("http://localhost:4173", `${ORIGIN}/main.js`)).root,
      "",
    );
  } finally {
    f.close();
  }
});
test("explicit associations survive restart and query changes, remain scoped to the script origin, and do not modify source", async () => {
  const f = fixture();
  try {
    const file = f.file("src/日本語 #?.tsx");
    await f.manager.setProject(ORIGIN, f.root);
    const linked = await f.manager.link(
      ORIGIN,
      "https://cdn.test/build/hash.js?secret=value",
      file,
    );
    await f.manager.open(
      ORIGIN,
      "https://cdn.test/build/hash.js?secret=other",
      linked.candidates[0].id,
    );
    assert.equal(f.opened[0], vscodeURL(file));
    assert.equal(fs.readFileSync(file, "utf8"), "// local source");
    const settingsFile = path.join(f.data, "script-projects.json");
    assert.ok(!fs.readFileSync(settingsFile, "utf8").includes("secret"));
    assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
    const second = createScriptProjects(f.settings);
    const result = await second.find(
      ORIGIN,
      "https://cdn.test/build/hash.js?cache=2",
    );
    assert.equal(result.candidates[0].remembered, true);
    assert.equal(
      (await second.find(ORIGIN, "https://other-cdn.test/build/hash.js"))
        .candidates.length,
      0,
    );
    second.clearProject(ORIGIN);
    assert.equal(createScriptProjects(f.settings).project(ORIGIN).root, "");
  } finally {
    f.close();
  }
});
test("unselected paths, external symlinks and swapped candidates never reach VS Code", async () => {
  const f = fixture();
  try {
    const outside = path.join(f.directory, "outside.js");
    fs.writeFileSync(outside, "outside");
    const file = f.file("main.js");
    fs.symlinkSync(outside, path.join(f.root, "linked.js"));
    await f.manager.setProject(ORIGIN, f.root);
    await assert.rejects(
      f.manager.link(ORIGIN, `${ORIGIN}/main.js`, outside),
      /プロジェクト内/,
    );
    await assert.rejects(
      f.manager.link(
        ORIGIN,
        `${ORIGIN}/main.js`,
        path.join(f.root, "linked.js"),
      ),
      /プロジェクト内/,
    );
    assert.equal(
      (await f.manager.find(ORIGIN, `${ORIGIN}/linked.js`)).candidates.length,
      0,
    );
    const result = await f.manager.find(ORIGIN, `${ORIGIN}/main.js`),
      id = result.candidates[0].id;
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/other.js`, id),
      /選択し直/,
    );
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/main.js`, file),
      /選択し直/,
    );
    fs.unlinkSync(file);
    fs.symlinkSync(outside, file);
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/main.js`, id),
      /プロジェクト内/,
    );
    assert.equal(f.opened.length, 0);
  } finally {
    f.close();
  }
});
test("project changes, navigation and invalidated candidate IDs cancel editor handoff", async () => {
  const f = fixture();
  try {
    f.file("main.js");
    await f.manager.setProject(ORIGIN, f.root);
    let result = await f.manager.find(ORIGIN, `${ORIGIN}/main.js`);
    await assert.rejects(
      f.manager.open(
        ORIGIN,
        `${ORIGIN}/main.js`,
        result.candidates[0].id,
        () => false,
      ),
      /表示対象/,
    );
    f.manager.invalidate();
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/main.js`, result.candidates[0].id),
      /選択し直/,
    );
    await assert.rejects(
      f.manager.find(ORIGIN, `${ORIGIN}/main.js`, () => false),
      /表示対象/,
    );
    result = await f.manager.find(ORIGIN, `${ORIGIN}/main.js`);
    f.manager.clearProject(ORIGIN);
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/main.js`, result.candidates[0].id),
      /選択し直/,
    );
    assert.equal(f.opened.length, 0);
  } finally {
    f.close();
  }
});
test("bounded searches and missing remembered files offer manual selection without opening stale files", async () => {
  const f = fixture({ maxEntries: 1 });
  try {
    const file = f.file("main.js");
    f.file("other.js");
    await f.manager.setProject(ORIGIN, f.root);
    await f.manager.link(ORIGIN, `${ORIGIN}/bundle.js`, file);
    fs.unlinkSync(file);
    const result = await f.manager.find(ORIGIN, `${ORIGIN}/bundle.js`);
    assert.equal(result.candidates.length, 0);
    assert.match(result.message, /指定済み/);
    f.file("third.js");
    assert.equal(
      (await f.manager.find(ORIGIN, `${ORIGIN}/other.js`)).limited,
      true,
    );
    assert.equal(f.opened.length, 0);
  } finally {
    f.close();
  }
});
test("a missing VS Code handler explains setup and a corrupt settings file is preserved", async () => {
  const f = fixture({
    openExternal: async () => {
      throw new Error("no handler");
    },
  });
  try {
    f.file("main.js");
    await f.manager.setProject(ORIGIN, f.root);
    const result = await f.manager.find(ORIGIN, `${ORIGIN}/main.js`);
    await assert.rejects(
      f.manager.open(ORIGIN, `${ORIGIN}/main.js`, result.candidates[0].id),
      /VS Codeを開けません/,
    );
    const settingsFile = path.join(f.data, "script-projects.json");
    fs.writeFileSync(settingsFile, "broken settings");
    const second = createScriptProjects(f.settings);
    assert.match(second.project(ORIGIN).error, /元のファイルは維持/);
    await assert.rejects(
      second.setProject(ORIGIN, f.root),
      /設定を読み込めません/,
    );
    assert.equal(fs.readFileSync(settingsFile, "utf8"), "broken settings");
  } finally {
    f.close();
  }
});
