const container = document.querySelector("#audio-compare");
if (container) {
  import(`/creative/home.js${new URL(import.meta.url).search}`)
    .then(({ mountAudioCompare }) => mountAudioCompare(container))
    .catch(() => { container.textContent = "The audio comparison could not load. Refresh this page to try again."; });
}
