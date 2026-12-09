function shortcutBindings(platform = process.platform, kind = "web") {
  const mac = platform === "darwin";
  const bindings = {
    address: { key: "l" },
    reload: { key: "r" },
    find: { key: "f" },
    print: { key: "p" },
    "bookmark-page": { key: "d" },
    history: { key: mac ? "y" : "h" },
    bookmarks: { key: "o", shift: true },
    "new-tab": { key: "t" },
    "close-tab": { key: "w" },
    "save-workset": { key: "s", shift: true },
    devtools: { key: "i", alt: mac, shift: !mac },
    "new-api-tab": { key: mac ? "t" : "a", alt: mac, shift: !mac },
    "new-terminal-tab": { key: "j", alt: mac, shift: !mac },
    "zoom-in": { key: "+", keys: ["+", "="], anyShift: true },
    "zoom-out": { key: "-" },
    "zoom-reset": { key: "0" },
  };
  if (!mac && kind === "terminal") {
    for (const action of [
      "address",
      "reload",
      "find",
      "print",
      "bookmark-page",
      "history",
      "zoom-in",
      "zoom-out",
      "zoom-reset",
    ])
      delete bindings[action];
    bindings["new-tab"].shift = true;
    bindings["close-tab"].shift = true;
    bindings.copy = { key: "c", shift: true };
    bindings.paste = { key: "v", shift: true };
  }
  return Object.fromEntries(
    Object.entries(bindings).map(([action, binding]) => {
      const key = binding.key.toUpperCase();
      return [
        action,
        {
          ...binding,
          accelerator: [
            mac ? "Cmd" : "Ctrl",
            binding.alt && "Alt",
            binding.shift && "Shift",
            key,
          ]
            .filter(Boolean)
            .join("+"),
          label: mac
            ? `⌘${binding.alt ? "⌥" : ""}${binding.shift ? "⇧" : ""}${key}`
            : `Ctrl+${binding.alt ? "Alt+" : ""}${binding.shift ? "Shift+" : ""}${key}`,
        },
      ];
    }),
  );
}
function shortcutAction(input, platform = process.platform, kind = "web") {
  if (input.type !== "keyDown") return null;
  const mac = platform === "darwin";
  if (!(mac ? input.meta && !input.control : input.control && !input.meta))
    return null;
  const key = input.key.toLowerCase();
  return (
    Object.entries(shortcutBindings(platform, kind)).find(
      ([, binding]) =>
        (binding.keys || [binding.key]).includes(key) &&
        Boolean(binding.alt) === Boolean(input.alt) &&
        (binding.anyShift || Boolean(binding.shift) === Boolean(input.shift)),
    )?.[0] || null
  );
}
function shortcutLabels(platform = process.platform, kind = "web") {
  return Object.fromEntries(
    Object.entries(shortcutBindings(platform, kind)).map(
      ([action, binding]) => [action, binding.label],
    ),
  );
}
module.exports = { shortcutBindings, shortcutAction, shortcutLabels };
