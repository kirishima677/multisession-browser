// A debugger connection belongs to the page, not to any one tool window.
function createPageDebugging() {
  const connections = new Map();
  function acquire(contents) {
    if (contents.isDestroyed()) throw new Error("対象のタブは閉じられました。");
    let connection = connections.get(contents.id);
    if (!connection) {
      if (contents.debugger.isAttached())
        throw new Error("別のデバッグ接続を利用中のため取得できません。");
      const leases = new Set();
      const cleanup = () => {
        if (connections.get(contents.id) === connection)
          connections.delete(contents.id);
        contents.debugger.removeListener("detach", cleanup);
        contents.removeListener("destroyed", cleanup);
      };
      connection = { contents, leases, cleanup };
      contents.debugger.on("detach", cleanup);
      contents.once("destroyed", cleanup);
      try {
        contents.debugger.attach("1.3");
        connections.set(contents.id, connection);
      } catch (error) {
        cleanup();
        throw error;
      }
    }
    const token = {};
    connection.leases.add(token);
    const attached = () =>
      connection.leases.has(token) &&
      connections.get(contents.id) === connection &&
      !contents.isDestroyed() &&
      contents.debugger.isAttached();
    return {
      get attached() {
        return attached();
      },
      sendCommand(method, params) {
        if (!attached())
          return Promise.reject(new Error("タブへの接続が切断されました。"));
        return contents.debugger.sendCommand(method, params);
      },
      release() {
        if (!connection.leases.delete(token) || connection.leases.size) return;
        if (connections.get(contents.id) !== connection) return;
        connection.cleanup();
        if (!contents.isDestroyed() && contents.debugger.isAttached()) {
          try {
            contents.debugger.detach();
          } catch {}
        }
      },
    };
  }
  return { acquire };
}
module.exports = { createPageDebugging };
