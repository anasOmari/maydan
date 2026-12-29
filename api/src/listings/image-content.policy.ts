/**
 * T73 image content policy: the declared MIME type is attacker
 * controlled. Before this, magic bytes were sniffed only for
 * application/octet-stream, so any file (HTML, script, polyglot)
 * declaring image/jpeg was stored and served as an image. The actual
 * bytes must now always sniff as JPEG/PNG/WebP and, when a concrete
 * image MIME is declared, must match it.
 */
export type ImageExt = 'jpg' | 'png' | 'webp';

const MIME_EXT: Record<string, ImageExt> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function sniffImageExt(buffer: Buffer): ImageExt | null {
  if (!buffer || buffer.length < 3) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

/**
 * Returns the extension to store under, or null to reject. A declared
 * image MIME must match the sniffed content; octet-stream (some mobile
 * clients) falls back to the sniffed type; anything else is rejected
 * even if the bytes happen to be an image.
 */
export function resolveImageExt(
  mimetype: string | undefined,
  buffer: Buffer,
): ImageExt | null {
  const sniffed = sniffImageExt(buffer);
  if (!sniffed) return null;
  if (mimetype === 'application/octet-stream') return sniffed;
  const declared = mimetype ? MIME_EXT[mimetype] : undefined;
  return declared === sniffed ? sniffed : null;
}

/**
 * T79 image size/dimension caps, enforced from the header BEFORE any
 * full decode or storage write. A tiny file can declare enormous
 * dimensions (decompression bomb): anything downstream that decodes
 * it (thumbnails, OCR, the buyer's phone) would allocate
 * width*height pixels. Caps: 5MB file, 16384px per side, 64MP total
 * — far above a legitimate listing photo, far below a bomb.
 * Dimensions are read from the header only; no decoder runs here.
 * An image whose header carries no readable dimensions is rejected:
 * it is not a well-formed JPEG/PNG/WebP whatever its magic bytes say.
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION_PX = 16_384;
export const MAX_IMAGE_PIXELS = 64_000_000;
export const IMAGE_TOO_LARGE_MESSAGE_AR =
  'حجم الصورة أكبر من الحد المسموح (5 ميغابايت)، صغّرها وحاول مجددًا.';
export const IMAGE_DIMENSIONS_TOO_LARGE_MESSAGE_AR =
  'أبعاد الصورة كبيرة أكثر من اللازم، صغّرها وحاول مجددًا.';
export const IMAGE_UNREADABLE_MESSAGE_AR =
  'تعذر قراءة أبعاد الصورة، جرّب صورة ثانية.';

export interface ImageDimensions {
  width: number;
  height: number;
}

function pngDimensions(buffer: Buffer): ImageDimensions | null {
  // Signature (8) + IHDR length (4) + 'IHDR' (4) + width/height BE32.
  if (buffer.length < 24) return null;
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
  0xcf,
]);

function jpegDimensions(buffer: Buffer): ImageDimensions | null {
  let offset = 2; // past SOI (FF D8), sniffing already verified it
  // Bounded scan: a real header reaches SOF within a few segments.
  for (let segment = 0; segment < 64; segment++) {
    if (offset + 1 >= buffer.length || buffer[offset] !== 0xff) return null;
    let marker = buffer[offset + 1];
    // Skip 0xFF padding bytes before the real marker.
    while (marker === 0xff) {
      offset += 1;
      if (offset + 1 >= buffer.length) return null;
      marker = buffer[offset + 1];
    }
    if (marker === 0xda || marker === 0xd9) return null; // SOS/EOI before SOF
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2; // standalone marker, no length field
      continue;
    }
    if (offset + 3 >= buffer.length) return null;
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (offset + 8 >= buffer.length) return null;
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

function webpDimensions(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 21) return null;
  const chunk = buffer.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X') {
    if (buffer.length < 30) return null;
    return {
      width: buffer.readUIntLE(24, 3) + 1,
      height: buffer.readUIntLE(27, 3) + 1,
    };
  }
  if (chunk === 'VP8 ') {
    // Frame tag (3) + start code 9D 01 2A (3) + 14-bit scaled dims.
    if (buffer.length < 30) return null;
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) {
      return null;
    }
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (buffer.length < 25 || buffer[20] !== 0x2f) return null;
    const bits = buffer.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

/** Header-only dimensions, or null when unreadable/malformed. */
export function parseImageDimensions(
  ext: ImageExt,
  buffer: Buffer,
): ImageDimensions | null {
  if (!buffer) return null;
  const dims =
    ext === 'png'
      ? pngDimensions(buffer)
      : ext === 'jpg'
        ? jpegDimensions(buffer)
        : webpDimensions(buffer);
  if (!dims || dims.width <= 0 || dims.height <= 0) return null;
  return dims;
}

export type ImageLimitsDecision =
  | { ok: true; dimensions: ImageDimensions }
  | { ok: false; messageAr: string };

/**
 * One gate for uploadImage, in cheap-to-expensive order: declared/
 * actual byte size first, then header dimensions. Callers must run
 * this before any storage write.
 */
export function evaluateImageLimits(
  ext: ImageExt,
  buffer: Buffer,
  declaredSize?: number,
): ImageLimitsDecision {
  if (
    (declaredSize !== undefined && declaredSize > MAX_IMAGE_BYTES) ||
    buffer.length > MAX_IMAGE_BYTES
  ) {
    return { ok: false, messageAr: IMAGE_TOO_LARGE_MESSAGE_AR };
  }
  const dimensions = parseImageDimensions(ext, buffer);
  if (!dimensions) {
    return { ok: false, messageAr: IMAGE_UNREADABLE_MESSAGE_AR };
  }
  if (
    dimensions.width > MAX_IMAGE_DIMENSION_PX ||
    dimensions.height > MAX_IMAGE_DIMENSION_PX ||
    dimensions.width * dimensions.height > MAX_IMAGE_PIXELS
  ) {
    return { ok: false, messageAr: IMAGE_DIMENSIONS_TOO_LARGE_MESSAGE_AR };
  }
  return { ok: true, dimensions };
}
