const container = document.querySelector("#video-clip");
if (container) {
  // A failed chunk stays failed in this document's module map. Retry once
  // with fresh HTML before the editor mounts. Never replay a handoff.
  const retrying = location.search === "?clip-retry=1" && !location.hash;
  const plainEntry = !location.search && !location.hash;
  import(`/creative/home.js${new URL(import.meta.url).search}`)
    .then(({ mountVideoClip }) => mountVideoClip(container))
    .then(() => {
      if (retrying) history.replaceState(history.state, "", location.pathname);
    }, () => {
      const main = container.querySelector("main") ?? container;
      const status = main.querySelector("p") ?? document.createElement("p");
      if (!status.parentNode) main.append(status);
      status.setAttribute("role", "alert");
      const offerRetry = () => {
        status.textContent = "The video tool could not load. Check your connection and try again.";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Try again";
        button.addEventListener("click", () => location.reload());
        main.append(button);
      };
      if (!plainEntry || !navigator.onLine || document.hidden) return offerRetry();
      status.textContent = "The video tool could not load. Trying again…";
      setTimeout(() => {
        if (document.hidden || location.search || location.hash) return offerRetry();
        location.replace("?clip-retry=1");
      }, 1000);
    });
}
