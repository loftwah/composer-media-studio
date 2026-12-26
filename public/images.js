const container = document.querySelector("#images");
if (container) {
  import(`/creative/images.js${new URL(import.meta.url).search}`)
    .then(({ mountImages }) => mountImages(container))
    .catch(() => {
      // Never reload a mounted editor or discard an in-progress local batch.
      if (container.querySelector(".image-page")) return;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Reload image tools";
      retry.addEventListener("click", () => location.reload());
      container.replaceChildren("Image tools could not load. ", retry);
    });
}
