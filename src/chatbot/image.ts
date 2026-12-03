import { LIMITS } from "./contract";

export interface AttachedImage {
  name: string;
  /** Base64 JPEG without the data: prefix. */
  dataBase64: string;
  previewUrl: string;
  bytes: number;
}

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

/** Shrinks the photo to at most 1600 px and re-encodes it as JPEG before upload. */
export async function prepareImage(file: File): Promise<AttachedImage> {
  if (!ACCEPTED.includes(file.type)) throw new Error("Please choose a JPG, PNG or WebP photo.");
  if (file.size > 25 * 1024 * 1024) throw new Error("That photo is too large. Please choose one under 25 MB.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const bytes = Math.floor((dataBase64.length * 3) / 4);
  if (bytes > LIMITS.imageBytes) throw new Error("That photo is too large even after resizing. Please choose a smaller one.");
  const name = file.name.replace(/[^\w.\- ]+/g, "").slice(0, 80) || "reference.jpg";
  return { name, dataBase64, previewUrl: dataUrl, bytes };
}
