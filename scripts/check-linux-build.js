if (process.platform !== "linux") {
  process.stderr.write(
    "Linux版はLinux環境で生成してください。Macからの生成方法は docs/linux-support.md を参照してください。\n",
  );
  process.exitCode = 1;
} else {
  // Detect missing or foreign node-pty binaries before packaging starts.
  require("node-pty");
}
