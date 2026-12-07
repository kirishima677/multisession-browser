// Electron 45 / Chromium 156: v11 is the Secret Service/KWallet provider.
// v10 uses a fixed fallback key. Unknown formats are rejected until verified.
// See docs/linux-support.md for the pinned upstream definitions.
const PROBE = "multisession-browser:linux-key-check:v1";
function trustedLinuxCipher(value) {
  return (
    Buffer.isBuffer(value) &&
    value.length > 3 &&
    value.subarray(0, 3).toString("ascii") === "v11"
  );
}
function createOSStorage(safeStorage, platform = process.platform) {
  const linux = platform === "linux";
  async function encryptStringAsync(plain) {
    const encrypted = await safeStorage.encryptStringAsync(plain);
    if (linux && !trustedLinuxCipher(encrypted))
      throw new Error(
        "OSの安全な鍵管理を確認できないため、暗号化保存を中止しました。",
      );
    return encrypted;
  }
  async function decryptStringAsync(encrypted) {
    if (linux && !trustedLinuxCipher(encrypted))
      throw new Error(
        "この環境で保存データの保護方式を確認できません。元のファイルを維持します。",
      );
    return safeStorage.decryptStringAsync(encrypted);
  }
  return {
    async isAsyncEncryptionAvailable() {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
      if (!linux) return true;
      if (safeStorage.getSelectedStorageBackend?.() === "basic_text")
        return false;
      try {
        const encrypted = await encryptStringAsync(PROBE);
        return (await decryptStringAsync(encrypted)).result === PROBE;
      } catch {
        return false;
      }
    },
    encryptStringAsync,
    decryptStringAsync,
    getSelectedStorageBackend: () => safeStorage.getSelectedStorageBackend?.(),
  };
}
module.exports = { createOSStorage, trustedLinuxCipher };
