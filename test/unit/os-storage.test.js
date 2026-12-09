const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createOSStorage } = require("../../src/os-storage");
function provider(tag, backend = "unknown") {
  return {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => backend,
    encryptStringAsync: async (text) => Buffer.from(tag + text),
    decryptStringAsync: async (data) => ({
      result: data.subarray(3).toString(),
    }),
  };
}
test("Linux rejects a fixed-key or unknown encryption provider even when availability is true", async () => {
  for (const tag of ["v10", "v12", "new"]) {
    const storage = createOSStorage(provider(tag), "linux");
    assert.equal(await storage.isAsyncEncryptionAvailable(), false);
    await assert.rejects(() => storage.encryptStringAsync("fixture"), /中止/);
    await assert.rejects(
      () => storage.decryptStringAsync(Buffer.from(tag + "fixture")),
      /元のファイル/,
    );
  }
  assert.equal(
    await createOSStorage(
      provider("v11", "basic_text"),
      "linux",
    ).isAsyncEncryptionAvailable(),
    false,
  );
});
test("Linux verifies the actual key provider with a round trip and checks every write", async () => {
  const api = provider("v11"),
    storage = createOSStorage(api, "linux");
  assert.equal(await storage.isAsyncEncryptionAvailable(), true);
  const encrypted = await storage.encryptStringAsync("fixture");
  assert.equal((await storage.decryptStringAsync(encrypted)).result, "fixture");
  api.encryptStringAsync = async () => Buffer.from("v10fallback");
  await assert.rejects(() => storage.encryptStringAsync("fixture"), /中止/);
});
test("other operating systems retain the native safeStorage API behavior", async () => {
  const api = provider("mac"),
    storage = createOSStorage(api, "darwin");
  assert.equal(await storage.isAsyncEncryptionAvailable(), true);
  assert.equal(
    (await storage.encryptStringAsync("fixture")).toString(),
    "macfixture",
  );
});
