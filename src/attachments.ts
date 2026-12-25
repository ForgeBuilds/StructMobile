import type { FileAttachment } from "./types";

const TEXT_EXT =
  /\.(txt|md|markdown|json|csv|tsv|xml|ya?ml|toml|ini|log|ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sql|sh|bash|zsh|css|scss|html?)$/i;
const MAX_TEXT = 20_000;
const MAX_PDF_PAGES = 30;

async function readDataUrl(file: File): Promise<string> {
  const original = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
  if (file.size <= 2 * 1024 * 1024) return original;
  return resizeImage(original, file.type || "image/jpeg");
}

async function resizeImage(dataUrl: string, mime: string): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0, width, height);
  const outputType = mime === "image/png" ? "image/png" : "image/jpeg";
  return canvas.toDataURL(outputType, 0.82);
}

async function pdfText(file: File): Promise<string> {
  // pdfjs is ~1 MB: load it only when a PDF is actually attached.
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    const parts: string[] = [];
    for (let i = 1; i <= pages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ");
      parts.push(`--- page ${i} ---\n${text}`);
    }
    return parts.join("\n\n").slice(0, MAX_TEXT);
  } finally {
    await task.destroy();
  }
}

/** Grab one frame from a video so a vision model has something to look at. */
async function videoFrame(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Could not read the video."));
    });
    video.currentTime = Math.min(1, (video.duration || 2) / 2);
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
    });
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 360;
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Reduce a picked file to something a text/vision model can consume:
 * images stay images, PDFs and text become extracted text, videos become one
 * frame, everything else is reported as attached-but-unreadable.
 */
export async function toAttachment(file: File): Promise<FileAttachment> {
  const mime = file.type || "";
  const name = file.name;
  // Inline media is base64 (1.33x in memory): cap it so a huge video cannot
  // freeze the webview.
  const MAX_INLINE = 8 * 1024 * 1024;
  if (file.size > MAX_INLINE && (mime.startsWith("image/") || mime.startsWith("video/"))) {
    return {
      name,
      mime,
      size: file.size,
      kind: "other",
      data: "",
      note: "Too large to inline (8 MB limit).",
    };
  }
  try {
    if (mime.startsWith("image/")) {
      return { name, mime, size: file.size, kind: "image", data: await readDataUrl(file) };
    }
    if (mime === "application/pdf" || /\.pdf$/i.test(name)) {
      return { name, mime, size: file.size, kind: "pdf", data: await pdfText(file) };
    }
    if (mime.startsWith("video/")) {
      const frame = await videoFrame(file);
      return {
        name,
        mime,
        size: file.size,
        kind: "video",
        data: frame ?? "",
        note: frame ? "first frame only" : "no frame could be read",
      };
    }
    if (mime.startsWith("text/") || mime === "application/json" || TEXT_EXT.test(name)) {
      return {
        name,
        mime,
        size: file.size,
        kind: "text",
        data: (await file.text()).slice(0, MAX_TEXT),
      };
    }
    return { name, mime, size: file.size, kind: "other", data: "" };
  } catch (error) {
    return {
      name,
      mime,
      size: file.size,
      kind: "other",
      data: "",
      note: error instanceof Error ? error.message : String(error),
    };
  }
}
