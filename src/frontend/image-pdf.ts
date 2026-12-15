// All page geometry uses PDF points (72 per inch), including the preview.
export type Paper = "A4" | "Letter" | "A5";
export type PageOrientation = "auto" | "portrait" | "landscape";
export type PageSettings = { paper: Paper; orientation: PageOrientation; margin: number };
export type PageImage = { url: string; width: number; height: number };

export function placePhoto(image: Pick<PageImage, "width" | "height">, settings: PageSettings) {
  const mm = 72 / 25.4;
  const paper = { A4: [210 * mm, 297 * mm], Letter: [612, 792], A5: [148 * mm, 210 * mm] }[settings.paper];
  const wide = settings.orientation === "landscape" || (settings.orientation === "auto" && image.width > image.height);
  const [width, height] = wide ? [paper[1], paper[0]] : paper;
  const inset = settings.margin * mm;
  const scale = Math.min((width - 2 * inset) / image.width, (height - 2 * inset) / image.height);
  if (!Number.isFinite(scale) || scale <= 0 || image.width < 1 || image.height < 1 || inset < 0)
    throw Error("Check the photo dimensions and page margins.");
  const w = image.width * scale, h = image.height * scale;
  return { width, height, photo: { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h } };
}

export async function makePhotoPdf(images: PageImage[], settings: PageSettings, signal: AbortSignal, progress: (page: number) => void) {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create({ updateMetadata: false });
  let total = 0;
  const tooLarge = "This PDF would be too large for Paperwork. Try fewer pages or smaller images.";
  for (const [i, source] of images.entries()) {
    signal.throwIfAborted();
    progress(i + 1);
    const layout = placePhoto(source, settings);
    // Only admitted local object URLs. Rasterise each page afresh so the PDF
    // contains neither source metadata nor a hidden layer under the picture.
    if (!source.url.startsWith("blob:")) throw Error("Choose a local image.");
    const img = new Image();
    const canvas = document.createElement("canvas");
    try {
      img.src = source.url;
      await img.decode();
      signal.throwIfAborted();
      if (img.naturalWidth !== source.width || img.naturalHeight !== source.height)
        throw Error("Check the image orientation. Try a processed copy.");
      const factor = Math.min(1, 2400 / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * factor));
      canvas.height = Math.max(1, Math.round(source.height * factor));
      const context = canvas.getContext("2d");
      if (!context) throw Error("This browser could not draw the page.");
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .92));
      if (!jpeg || jpeg.type !== "image/jpeg") throw Error("Could not encode this page.");
      total += jpeg.size;
      if (total > 29 * 1024 * 1024) throw Error(tooLarge);
      signal.throwIfAborted();
      const photo = await doc.embedJpg(await jpeg.arrayBuffer());
      doc.addPage([layout.width, layout.height]).drawImage(photo, layout.photo);
    } finally {
      canvas.width = canvas.height = 0;
      img.removeAttribute("src");
    }
  }
  signal.throwIfAborted();
  const bytes = await doc.save();
  if (bytes.byteLength > 30 * 1024 * 1024) throw Error(tooLarge);
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
