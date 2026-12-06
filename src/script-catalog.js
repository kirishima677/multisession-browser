const MAX_SCRIPTS = 500;
const MAX_SOURCE = 2 * 1024 * 1024;
function createScriptCatalog() {
  const entries = new Map();
  let sequence = 0,
    limited = false;
  function put(resource) {
    if (
      resource.type !== "Script" ||
      typeof resource.url !== "string" ||
      resource.url.length > 16384 ||
      !/^https?:\/\//i.test(resource.url)
    )
      return null;
    let url;
    try {
      url = new URL(resource.url);
    } catch {
      return null;
    }
    const key = `${resource.frameId || ""}\0${resource.url}`;
    let entry = entries.get(key);
    if (!entry) {
      if (entries.size >= MAX_SCRIPTS) {
        limited = true;
        return null;
      }
      entry = {
        id: String(++sequence),
        name: url.pathname.split("/").pop() || url.hostname,
        domain: url.host,
        url: resource.url,
        frameId: resource.frameId || "",
        state: "loaded",
      };
      entries.set(key, entry);
    }
    for (const field of ["requestId", "state", "status", "contentSize", "note"])
      if (resource[field] !== undefined) entry[field] = resource[field];
    return entry;
  }
  function addTree(tree) {
    for (const resource of tree.resources || [])
      put({
        ...resource,
        frameId: tree.frame.id,
        state: resource.failed || resource.canceled ? "failed" : "loaded",
      });
    for (const child of tree.childFrames || []) addTree(child);
  }
  return {
    put,
    addTree,
    list: () => [...entries.values()].map((entry) => ({ ...entry })),
    get: (id) => [...entries.values()].find((entry) => entry.id === id),
    removeFrame(id) {
      for (const [key, entry] of entries)
        if (entry.frameId === id) entries.delete(key);
    },
    clear() {
      entries.clear();
      limited = false;
    },
    limited: () => limited,
  };
}
module.exports = { createScriptCatalog, MAX_SCRIPTS, MAX_SOURCE };
