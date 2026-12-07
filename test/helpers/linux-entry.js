// Playwright's Electron loader selects password-store=basic and a mock keychain.
// Source tests must exercise the real Secret Service, including its absence.
const { app } = require("electron");
app.commandLine.appendSwitch("password-store", "gnome-libsecret");
app.commandLine.removeSwitch("use-mock-keychain");
require("../../src/main");
