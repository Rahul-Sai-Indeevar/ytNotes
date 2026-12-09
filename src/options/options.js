import { api } from "../shared/browser.js";

const version = document.getElementById("version");
if (version) {
  version.textContent = api.runtime.getManifest().version;
}
