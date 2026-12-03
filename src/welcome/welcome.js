// Welcome page, opened once on first install (background.js). The links work without this script;
// it only adds the version and opens the sample review in this tab via the extension's own URL.

const hasRuntime = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest;

if (hasRuntime) {
  document.getElementById("version").textContent = "v" + chrome.runtime.getManifest().version;
  document.getElementById("trySample").href = chrome.runtime.getURL("analysis/analysis.html#sample");
}
