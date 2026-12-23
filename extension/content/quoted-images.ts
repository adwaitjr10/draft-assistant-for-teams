// Reads the images of the quoted message, as Teams already shows them.
// Nothing is downloaded: the picture is on the page as a blob.

import { maximumQuotedImageBytes, maximumQuotedImages, type QuotedImage } from "../../shared/message-types";
import { toBase64 } from "./base64";
import type { QuotedMessage } from "./message-reader";

const readableTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

async function readShownBlob(image: HTMLImageElement): Promise<Blob | null> {
  if (!image.src.startsWith("blob:") && !image.src.startsWith("data:")) {
    return null;
  }
  const blob = await (await fetch(image.src)).blob();
  return readableTypes.has(blob.type) && blob.size > 0 && blob.size <= maximumQuotedImageBytes ? blob : null;
}

// For other image types and for images that are too large as they are.
async function redrawAsJpeg(image: HTMLImageElement): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (context === null || canvas.width === 0 || canvas.height === 0) {
    return null;
  }
  // JPEG has no transparency; without this it would turn black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  return blob !== null && blob.size <= maximumQuotedImageBytes ? blob : null;
}

async function readImage(image: HTMLImageElement): Promise<string | null> {
  for (const read of [readShownBlob, redrawAsJpeg]) {
    try {
      const blob = await read(image);
      if (blob !== null) {
        return await toBase64(blob);
      }
    } catch {
      // The browser refused this way (for example an image from another site); try the next.
    }
  }
  return null;
}

export async function readQuotedImages(quotes: readonly QuotedMessage[]): Promise<QuotedImage[]> {
  const shown = quotes.flatMap((message, quote) => message.images.map((image) => ({ quote, image }))).slice(0, maximumQuotedImages);
  const read = await Promise.all(shown.map(async ({ quote, image }) => ({ quote, data: await readImage(image) })));
  return read.flatMap(({ quote, data }) => (data === null ? [] : [{ quote, data }]));
}
