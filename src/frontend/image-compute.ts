import type { Job, Result } from "./image-worker.ts";

export function computeImage<J extends Job>(
  job: J,
  signal?: AbortSignal,
): Promise<Result<J["kind"]>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const revision =
      document.getElementById("images")?.dataset.studioRevision ?? "";
    const worker = new Worker(
      "/creative/image-worker.js?v=" + encodeURIComponent(revision),
      { type: "module" },
    );
    function dispose() {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    }
    function abort() {
      dispose();
      reject(new DOMException("Image processing stopped.", "AbortError"));
    }
    function fail() {
      dispose();
      reject(
        new Error(
          "This browser could not finish the local image job. Try a smaller image or reload the page.",
        ),
      );
    }
    const deadline = setTimeout(fail, 45000);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }) => {
      dispose();
      if (data.error) reject(new Error(data.error));
      else resolve(data.value);
    };
    try {
      // Bounce sequences reuse frames. Transfer each backing store exactly once.
      const buffers =
        job.kind === "gif"
          ? job.options.frames.map((frame) => frame.buffer)
          : [job.data.buffer];
      worker.postMessage(job, [...new Set(buffers)]);
    } catch {
      fail();
    }
  });
}
