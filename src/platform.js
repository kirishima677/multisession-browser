function platformName(platform = process.platform) {
  return (
    { darwin: "macOS", linux: "Linux", win32: "Windows" }[platform] || platform
  );
}
function windowChrome(platform = process.platform) {
  return platform === "darwin"
    ? {
        titleBarStyle: "hiddenInset",
        trafficLightPosition: { x: 18, y: 20 },
      }
    : {};
}
module.exports = { platformName, windowChrome };
