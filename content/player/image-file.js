/**
 * Standalone player — local background image, chosen in the Visuals panel.
 *
 * Validates a user-chosen file, flattens it to a still on black, resizes it to
 * at most 2048 px and re-encodes it as JPEG until it fits 2 MiB. The result is
 * stored as { v, mime, data, width, height } in chrome.storage.local under one
 * key with a single set(), so a failed write keeps the previous image. No file
 * name, path or original bytes are kept anywhere.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const IMAGE_KEY = "scxPlayerImage";
  const MAX_INPUT_BYTES = 10 * 1024 * 1024;
  const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
  const MAX_EDGE = 2048;
  const MIN_EDGE = 16;
  const MAX_SOURCE_EDGE = 16384;
  const QUALITIES = [0.9, 0.84, 0.78, 0.7, 0.62, 0.54, 0.46];
  const ALLOWED = Object.freeze(["image/jpeg", "image/png", "image/webp"]);

  class ImageError extends Error {}

  /** MIME type from the file's first bytes, else null. */
  function sniffMime(bytes) {
    const b = bytes;
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      return "image/jpeg";
    }
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (b.length >= 8 && png.every((v, i) => b[i] === v)) {
      return "image/png";
    }
    const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
    if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
      return "image/webp";
    }
    return null;
  }

  /** Scale (w, h) so the longer edge is at most maxEdge. */
  function fitSize(width, height, maxEdge = MAX_EDGE) {
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return global.btoa(binary);
  }

  function validateFile(file, head) {
    if (!file || typeof file.size !== "number") {
      throw new ImageError("Choose an image file.");
    }
    if (file.size > MAX_INPUT_BYTES) {
      throw new ImageError("That image is larger than 10 MB.");
    }
    const sniffed = sniffMime(head);
    if (!ALLOWED.includes(file.type) || !sniffed) {
      throw new ImageError("Use a JPEG, PNG or WebP image.");
    }
  }

  function canvasToBlob(canvas, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  }

  /**
   * File → storable record. Rejects with ImageError (user-facing message).
   * @param {File} file
   */
  async function prepareImage(file) {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    validateFile(file, head);
    let bitmap;
    try {
      bitmap = await global.createImageBitmap(file);
    } catch {
      throw new ImageError("This image could not be read.");
    }
    try {
      const { width: w0, height: h0 } = bitmap;
      if (Math.min(w0, h0) < MIN_EDGE || Math.max(w0, h0) > MAX_SOURCE_EDGE) {
        throw new ImageError("Use an image between 16 and 16384 pixels per side.");
      }
      const { width, height } = fitSize(w0, h0);
      const canvas = global.document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      // Flatten transparency (and any animation, via the first frame) onto black.
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, width, height);
      for (const quality of QUALITIES) {
        const blob = await canvasToBlob(canvas, quality);
        if (blob && blob.size <= MAX_OUTPUT_BYTES) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          return { v: 1, mime: "image/jpeg", data: bytesToBase64(bytes), width, height };
        }
      }
      throw new ImageError("This image could not be made small enough.");
    } finally {
      bitmap.close();
    }
  }

  function storageCall(method, arg) {
    return new Promise((resolve, reject) => {
      global.chrome.storage.local[method](arg, (result) => {
        const error = global.chrome.runtime.lastError;
        if (error) {
          reject(new ImageError("The image could not be saved. The previous image is kept."));
          return;
        }
        resolve(result);
      });
    });
  }

  const saveImage = (record) => storageCall("set", { [IMAGE_KEY]: record });
  const removeImage = () => storageCall("remove", IMAGE_KEY);
  const readImage = () => storageCall("get", IMAGE_KEY).then((r) => (r && r[IMAGE_KEY]) || null);

  const NS = (global.__scxPlayer = global.__scxPlayer || {});
  NS.imageFile = global.ScxPlayerImage = Object.freeze({
    IMAGE_KEY,
    MAX_INPUT_BYTES,
    MAX_OUTPUT_BYTES,
    MAX_EDGE,
    ImageError,
    sniffMime,
    fitSize,
    prepareImage,
    saveImage,
    removeImage,
    readImage,
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
