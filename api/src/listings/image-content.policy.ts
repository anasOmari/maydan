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
