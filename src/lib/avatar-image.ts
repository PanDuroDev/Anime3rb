export const AVATAR_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const AVATAR_MAX_DIMENSION = 8192;
export const AVATAR_OUTPUT_SIZE = 512;
export const BACKGROUND_OUTPUT_WIDTH = 1920;
export const BACKGROUND_OUTPUT_HEIGHT = 1080;

const AVATAR_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp",
]);
const BACKGROUND_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp",
]);

export class AvatarImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AvatarImageError";
  }
}

export type ProcessedImage = {
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  animated: boolean;
};

export type ProcessedAvatar = {
  image: ProcessedImage;
  poster: ProcessedImage | null;
};

export type ProcessedPickerBackground = {
  image: ProcessedImage;
  poster: ProcessedImage | null;
};

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new AvatarImageError("The browser could not prepare that image."));
    }, mime, quality);
  });
}

/** Minimal RIFF walk; only detects animation, never decodes image data. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const riff = String.fromCharCode(...bytes.subarray(0, 4));
  const webp = String.fromCharCode(...bytes.subarray(8, 12));
  if (riff !== "RIFF" || webp !== "WEBP") return false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24);
    if (id === "ANIM") return true;
    if (size <= 0) return false;
    offset += 8 + size + (size % 2);
  }
  return false;
}

export function validateAvatarFile(file: Pick<File, "type" | "size">): void {
  if (file.type === "image/svg+xml" || file.type.includes("svg")) {
    throw new AvatarImageError("SVG images are not supported. Choose a JPEG, PNG, WebP, GIF, AVIF or BMP image.");
  }
  if (!AVATAR_MIME_TYPES.has(file.type)) {
    throw new AvatarImageError("Choose a JPEG, PNG, WebP, GIF, AVIF or BMP image.");
  }
  if (file.size <= 0) throw new AvatarImageError("That image file is empty.");
  if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
    throw new AvatarImageError("Choose an image no larger than 20 MB.");
  }
}

export function validateBackgroundFile(file: Pick<File, "type" | "size">): void {
  if (file.type === "image/svg+xml" || file.type.includes("svg")) {
    throw new AvatarImageError("SVG backgrounds are not supported.");
  }
  if (!BACKGROUND_MIME_TYPES.has(file.type)) {
    throw new AvatarImageError("Choose a JPEG, PNG, WebP, GIF, AVIF or BMP background.");
  }
  if (file.size <= 0) throw new AvatarImageError("That image file is empty.");
  if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
    throw new AvatarImageError("Choose a background no larger than 20 MB.");
  }
}

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Fall through to the HTMLImageElement decoder below.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new AvatarImageError("That image could not be decoded."));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function drawCenterCrop(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
): void {
  const context = canvas.getContext("2d");
  if (!context) throw new AvatarImageError("Image editing is unavailable in this browser.");
  const scale = Math.max(targetWidth / width, targetHeight / height);
  const sourceWidth = targetWidth / scale;
  const sourceHeight = targetHeight / scale;
  const sourceX = (width - sourceWidth) / 2;
  const sourceY = (height - sourceHeight) / 2;
  context.clearRect(0, 0, targetWidth, targetHeight);
  context.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, targetWidth, targetHeight);
}

async function renderBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
  preferredMime: string,
  quality: number,
): Promise<{ blob: Blob; mime: string }> {
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  drawCenterCrop(canvas, source, width, height, targetWidth, targetHeight);
  try {
    const blob = await canvasToBlob(canvas, preferredMime, quality);
    return { blob, mime: preferredMime };
  } catch (error) {
    if (preferredMime !== "image/webp") throw error;
    const blob = await canvasToBlob(canvas, "image/png", 1);
    return { blob, mime: "image/png" };
  }
}

function checkDimensions(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new AvatarImageError("That image could not be decoded.");
  }
  if (width > AVATAR_MAX_DIMENSION || height > AVATAR_MAX_DIMENSION) {
    throw new AvatarImageError("Choose an image no larger than 8192 by 8192 pixels.");
  }
}

/**
 * Validate by decoding (not by extension), strip metadata by re-encoding static
 * images, and keep an animated GIF/WebP plus a static poster for the header.
 */
export async function processAvatarFile(file: File): Promise<ProcessedAvatar> {
  validateAvatarFile(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const animated = file.type === "image/gif" || (file.type === "image/webp" && isAnimatedWebp(bytes));
  const decoded = await decodeImage(file);
  try {
    checkDimensions(decoded.width, decoded.height);
    if (!animated) {
      const rendered = await renderBlob(
        decoded.source,
        decoded.width,
        decoded.height,
        AVATAR_OUTPUT_SIZE,
        AVATAR_OUTPUT_SIZE,
        "image/webp",
        0.9,
      );
      return {
        image: { ...rendered, width: AVATAR_OUTPUT_SIZE, height: AVATAR_OUTPUT_SIZE, animated: false },
        poster: null,
      };
    }

    const poster = await renderBlob(
      decoded.source,
      decoded.width,
      decoded.height,
      AVATAR_OUTPUT_SIZE,
      AVATAR_OUTPUT_SIZE,
      "image/webp",
      0.9,
    );
    return {
      image: {
        blob: file,
        mime: file.type,
        width: decoded.width,
        height: decoded.height,
        animated: true,
      },
      poster: { ...poster, width: AVATAR_OUTPUT_SIZE, height: AVATAR_OUTPUT_SIZE, animated: false },
    };
  } finally {
    decoded.release();
  }
}

/** Device-wide picker wallpaper; animated GIF/WebP keeps its poster for reduced motion. */
export async function processPickerBackgroundFile(file: File): Promise<ProcessedPickerBackground> {
  validateBackgroundFile(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const animated = file.type === "image/gif"
    || (file.type === "image/webp" && isAnimatedWebp(bytes));
  const decoded = await decodeImage(file);
  try {
    checkDimensions(decoded.width, decoded.height);
    const rendered = await renderBlob(
      decoded.source,
      decoded.width,
      decoded.height,
      BACKGROUND_OUTPUT_WIDTH,
      BACKGROUND_OUTPUT_HEIGHT,
      "image/webp",
      0.85,
    );
    const poster = {
      ...rendered,
      width: BACKGROUND_OUTPUT_WIDTH,
      height: BACKGROUND_OUTPUT_HEIGHT,
      animated: false,
    };
    if (animated) {
      return {
        image: {
          blob: file,
          mime: file.type,
          width: decoded.width,
          height: decoded.height,
          animated: true,
        },
        poster,
      };
    }
    return { image: poster, poster: null };
  } finally {
    decoded.release();
  }
}
