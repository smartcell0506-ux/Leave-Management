const COMPRESSIBLE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

/**
 * Client-side canvas compression for uploaded image documents.
 * Shrinks multi-megabyte mobile camera photos (to max 1280px, ~120-220 KB JPEG)
 * while leaving PDFs and tiny (<180 KB) images untouched.
 */
export async function compressImageForUpload(
  file: File,
  options?: {
    maxDimension?: number;
    quality?: number;
    skipBelowBytes?: number;
  }
): Promise<File> {
  if (typeof window === 'undefined' || !COMPRESSIBLE_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return file;
  }

  const maxDimension = options?.maxDimension ?? 1280;
  const quality = options?.quality ?? 0.78;
  const skipBelowBytes = options?.skipBelowBytes ?? 180 * 1024;

  if (file.size <= skipBelowBytes) {
    return file;
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl!;
    });

    const srcWidth = img.naturalWidth || img.width;
    const srcHeight = img.naturalHeight || img.height;
    if (!srcWidth || !srcHeight) return file;

    const longest = Math.max(srcWidth, srcHeight);
    const scale = longest > maxDimension ? maxDimension / longest : 1;
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    // White background ensures PNG/WebP transparency turns clean white in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    if (!compressedBlob || compressedBlob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'attachment';
    return new File([compressedBlob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
