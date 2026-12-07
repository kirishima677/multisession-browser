const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  shortcutBindings,
  shortcutAction,
  shortcutLabels,
} = require("../../src/shortcuts");
const key = (key, extra = {}) => ({ type: "keyDown", key, ...extra });
test("OS bindings provide consistent labels, accelerators and input actions", () => {
  assert.equal(shortcutBindings("darwin").address.accelerator, "Cmd+L");
  assert.equal(shortcutLabels("darwin").devtools, "⌘⌥I");
  assert.equal(shortcutLabels("linux").devtools, "Ctrl+Shift+I");
  assert.equal(shortcutAction(key("l", { meta: true }), "darwin"), "address");
  assert.equal(shortcutAction(key("l", { control: true }), "linux"), "address");
  assert.equal(
    shortcutAction(key("i", { control: true, shift: true }), "linux"),
    "devtools",
  );
  assert.equal(
    shortcutAction(key("t", { control: true, alt: true }), "linux"),
    null,
  );
  assert.equal(
    shortcutAction(key("l", { control: true, alt: true }), "linux"),
    null,
  );
});
test("Linux terminals retain Ctrl controls and use Shift for application tab and clipboard commands", () => {
  for (const letter of ["c", "d", "r", "l", "p", "f", "h", "a", "w", "t"])
    assert.equal(
      shortcutAction(key(letter, { control: true }), "linux", "terminal"),
      null,
    );
  assert.equal(
    shortcutAction(
      key("w", { control: true, shift: true }),
      "linux",
      "terminal",
    ),
    "close-tab",
  );
  assert.equal(
    shortcutAction(
      key("c", { control: true, shift: true }),
      "linux",
      "terminal",
    ),
    "copy",
  );
  assert.equal(
    shortcutAction(
      key("v", { control: true, shift: true }),
      "linux",
      "terminal",
    ),
    "paste",
  );
  assert.equal(
    shortcutAction(key("r", { meta: true }), "darwin", "terminal"),
    "reload",
  );
});
