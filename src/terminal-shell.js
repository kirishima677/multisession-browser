const fs = require("node:fs");
const path = require("node:path");
function resolveShell({
  platform = process.platform,
  env = process.env,
  executable = isExecutable,
} = {}) {
  const candidates = [
    env.SHELL,
    ...(platform === "darwin"
      ? ["/bin/zsh", "/bin/bash", "/bin/sh"]
      : ["/bin/bash", "/bin/sh"]),
  ];
  const shell = candidates.find(
    (candidate) =>
      typeof candidate === "string" &&
      path.isAbsolute(candidate) &&
      executable(candidate),
  );
  if (!shell) throw new Error("利用できるログインシェルが見つかりません。");
  return shell;
}
function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
module.exports = { resolveShell };
