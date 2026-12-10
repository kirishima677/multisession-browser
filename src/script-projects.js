const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const SOURCE_EXTENSIONS = [
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "mts",
  "cts",
  "vue",
  "svelte",
];
const SKIP = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".cache",
  "coverage",
  ".idea",
  ".vscode",
]);
function resourceKey(value) {
  const url = new URL(value);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    value.length > 16384
  )
    throw new Error("HTTP(S)のJavaScriptを選択してください。");
  return `${url.origin}${url.pathname}`;
}
function within(root, file) {
  const relative = path.relative(root, file);
  return (
    relative &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}
function sourceFile(file) {
  const extension = path.extname(file).slice(1).toLowerCase();
  return !extension || SOURCE_EXTENSIONS.includes(extension);
}
function vscodeURL(file) {
  if (!path.isAbsolute(file)) throw new Error("ファイルの絶対パスが必要です。");
  return `vscode://file${file.split(path.sep).map(encodeURIComponent).join("/")}`;
}

// Only folders chosen in the native dialog are searched. No script is executed,
// downloaded or written back; candidates are revalidated before editor handoff.
function createScriptProjects({
  directory,
  openExternal,
  maxEntries = 20000,
  maxCandidates = 100,
  scanMs = 2000,
}) {
  const settingsFile = path.join(directory, "script-projects.json");
  let projects = new Map(),
    epoch = 0,
    loadError = "";
  const candidates = new Map();
  try {
    if (fs.statSync(settingsFile).size > 1024 * 1024) throw new Error("size");
    const data = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    if (
      data.version !== 1 ||
      !Array.isArray(data.projects) ||
      data.projects.length > 50
    )
      throw new Error("format");
    for (const item of data.projects) {
      if (
        new URL(item.origin).origin !== item.origin ||
        resourceKey(item.origin) !== `${item.origin}/` ||
        !path.isAbsolute(item.root) ||
        !Array.isArray(item.bindings) ||
        item.bindings.length > 200
      )
        throw new Error("format");
      const bindings = new Map();
      for (const [url, relative] of item.bindings) {
        if (
          resourceKey(url) !== url ||
          typeof relative !== "string" ||
          !within(item.root, path.resolve(item.root, relative)) ||
          path.isAbsolute(relative)
        )
          throw new Error("format");
        bindings.set(url, relative);
      }
      projects.set(item.origin, { root: item.root, bindings });
    }
  } catch (error) {
    if (error.code !== "ENOENT")
      loadError =
        "ローカルファイルの設定を読み込めません。script-projects.jsonを確認してください。元のファイルは維持します。";
    projects.clear();
  }
  function save(next) {
    if (loadError) throw new Error(loadError);
    const data = {
      version: 1,
      projects: [...next].map(([origin, p]) => ({
        origin,
        root: p.root,
        bindings: [...p.bindings],
      })),
    };
    const serialized = JSON.stringify(data, null, 2);
    if (Buffer.byteLength(serialized) > 1024 * 1024)
      throw new Error(
        "ローカルファイルの設定が保存上限に達しました。不要なサイトの設定を解除してください。",
      );
    const temp = `${settingsFile}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, serialized, {
        mode: 0o600,
        flag: "wx",
      });
      fs.renameSync(temp, settingsFile);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    projects = next;
  }
  function project(origin) {
    return { root: projects.get(origin)?.root || "", error: loadError };
  }
  function check(origin, root, run, guard) {
    if (!guard() || epoch !== run || projects.get(origin)?.root !== root)
      throw new Error(
        "表示対象またはプロジェクトが変わりました。ファイルを選択し直してください。",
      );
  }
  async function validate(root, file) {
    let resolved;
    try {
      resolved = await fsp.realpath(file);
    } catch {
      throw new Error(
        "ローカルファイルが見つかりません。対応するファイルを指定し直してください。",
      );
    }
    if (
      !within(root, resolved) ||
      !sourceFile(resolved) ||
      !(await fsp.stat(resolved)).isFile()
    )
      throw new Error(
        "選択したプロジェクト内のJavaScript・ソースファイルを指定してください。",
      );
    return resolved;
  }
  async function setProject(origin, folder, guard = () => true) {
    resourceKey(origin);
    const root = await fsp.realpath(folder);
    if (!(await fsp.stat(root)).isDirectory() || root === path.parse(root).root)
      throw new Error("ローカルのプロジェクトフォルダを選択してください。");
    if (!guard())
      throw new Error(
        "対象ページが変わりました。プロジェクトを選択し直してください。",
      );
    if (!projects.has(origin) && projects.size >= 50)
      throw new Error(
        "プロジェクトは50サイトまで登録できます。不要な設定を解除してください。",
      );
    if (projects.get(origin)?.root === root) return project(origin);
    const next = new Map(projects);
    next.set(origin, { root, bindings: new Map() });
    save(next);
    epoch++;
    candidates.clear();
    return project(origin);
  }
  function clearProject(origin) {
    const next = new Map(projects);
    next.delete(origin);
    save(next);
    epoch++;
    candidates.clear();
  }
  function remember(origin, key, relative) {
    const p = projects.get(origin),
      bindings = new Map(p.bindings);
    bindings.delete(key);
    bindings.set(key, relative);
    if (bindings.size > 200) bindings.delete(bindings.keys().next().value);
    const next = new Map(projects);
    next.set(origin, { ...p, bindings });
    save(next);
  }
  function result(origin, key, root, files, limited = false, message = "") {
    // Keep only the currently selected script's candidates; renderer paths are
    // never accepted as editor targets.
    candidates.clear();
    return {
      root,
      limited,
      message,
      candidates: files.map(({ file, remembered = false }) => {
        const id = randomUUID(),
          relative = path.relative(root, file);
        candidates.set(id, { origin, key, root, file, epoch });
        return { id, relative, remembered };
      }),
    };
  }
  async function find(origin, url, guard = () => true) {
    const key = resourceKey(url),
      p = projects.get(origin),
      run = epoch;
    if (loadError) throw new Error(loadError);
    if (!p)
      return {
        root: "",
        candidates: [],
        limited: false,
        message: "ローカルプロジェクトを選択してください。",
      };
    const checkCurrent = () => check(origin, p.root, run, guard);
    let message = "";
    if (p.bindings.has(key)) {
      try {
        const file = await validate(
          p.root,
          path.resolve(p.root, p.bindings.get(key)),
        );
        checkCurrent();
        return result(origin, key, p.root, [{ file, remembered: true }]);
      } catch {
        checkCurrent();
        message =
          "指定済みのファイルが見つかりません。対応を指定し直してください。";
      }
    }
    let parts;
    try {
      parts = new URL(key).pathname.split("/").map(decodeURIComponent);
    } catch {
      throw new Error(
        "URLのファイル名を読み取れません。ファイルを手動で指定してください。",
      );
    }
    const name = parts.pop(),
      files = [],
      pending = [{ dir: p.root, depth: 0 }];
    const deadline = Date.now() + scanMs;
    let visited = 0,
      limited = false;
    while (pending.length && !limited) {
      checkCurrent();
      const { dir, depth } = pending.pop();
      let handle;
      try {
        const real = await fsp.realpath(dir);
        if (real !== p.root && !within(p.root, real)) continue;
        handle = await fsp.opendir(real);
      } catch (error) {
        if (dir === p.root)
          throw new Error(
            "プロジェクトフォルダを読み取れません。場所とアクセス権を確認してください。",
          );
        continue;
      }
      for await (const entry of handle) {
        checkCurrent();
        if (++visited > maxEntries || Date.now() > deadline) {
          limited = true;
          break;
        }
        if (entry.isSymbolicLink()) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory() && !SKIP.has(entry.name)) {
          if (depth < 20) pending.push({ dir: file, depth: depth + 1 });
          else limited = true;
        } else if (entry.isFile() && entry.name === name && sourceFile(file)) {
          files.push({ file });
          if (files.length >= maxCandidates) {
            limited = true;
            break;
          }
        }
      }
    }
    checkCurrent();
    const score = (file) => {
      const local = path.relative(p.root, file).split(path.sep);
      let n = 0;
      for (
        let i = parts.length - 1, j = local.length - 2;
        i >= 0 && j >= 0 && parts[i] === local[j];
        i--, j--
      )
        n++;
      return n;
    };
    files.sort(
      (a, b) => score(b.file) - score(a.file) || a.file.localeCompare(b.file),
    );
    return result(origin, key, p.root, files, limited, message);
  }
  async function link(origin, url, selectedFile, guard = () => true) {
    const key = resourceKey(url),
      p = projects.get(origin),
      run = epoch;
    if (!p) throw new Error("先にローカルプロジェクトを選択してください。");
    const file = await validate(p.root, selectedFile);
    check(origin, p.root, run, guard);
    remember(origin, key, path.relative(p.root, file));
    return result(origin, key, p.root, [{ file, remembered: true }]);
  }
  async function open(origin, url, id, guard = () => true) {
    const key = resourceKey(url),
      candidate = candidates.get(id);
    if (!candidate || candidate.origin !== origin || candidate.key !== key)
      throw new Error("対応するファイルを選択し直してください。");
    const file = await validate(candidate.root, candidate.file);
    check(origin, candidate.root, candidate.epoch, guard);
    try {
      await openExternal(vscodeURL(file));
    } catch {
      throw new Error(
        "VS Codeを開けませんでした。このコンピューターにVS Codeをインストールし、vscode://リンクを開ける状態にしてください。",
      );
    }
    check(origin, candidate.root, candidate.epoch, guard);
    remember(origin, key, path.relative(candidate.root, file));
    return { opened: true, relative: path.relative(candidate.root, file) };
  }
  return {
    project,
    setProject,
    clearProject,
    find,
    link,
    open,
    invalidate: () => candidates.clear(),
  };
}
module.exports = {
  createScriptProjects,
  resourceKey,
  vscodeURL,
  SOURCE_EXTENSIONS,
};
