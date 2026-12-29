import { describe, expect, it } from 'vitest';
import { resolveImageExt, sniffImageExt } from './image-content.policy.js';

/** T73: declared MIME must match actual magic bytes, always. */
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32),
]);
const webp = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.alloc(4),
  Buffer.from('WEBP', 'ascii'),
  Buffer.alloc(16),
]);
const html = Buffer.from('<html><script>alert(1)</script></html>');

describe('T73 image content sniffing', () => {
  it('sniffs real JPEG/PNG/WebP signatures', () => {
    expect(sniffImageExt(jpeg)).toBe('jpg');
    expect(sniffImageExt(png)).toBe('png');
    expect(sniffImageExt(webp)).toBe('webp');
    expect(sniffImageExt(html)).toBeNull();
    expect(sniffImageExt(Buffer.alloc(0))).toBeNull();
  });

  it('accepts matching declared types and octet-stream fallback', () => {
    expect(resolveImageExt('image/jpeg', jpeg)).toBe('jpg');
    expect(resolveImageExt('image/png', png)).toBe('png');
    expect(resolveImageExt('image/webp', webp)).toBe('webp');
    expect(resolveImageExt('application/octet-stream', png)).toBe('png');
  });

  it('rejects disguised files: non-image bytes declaring an image type', () => {
    expect(resolveImageExt('image/jpeg', html)).toBeNull();
    expect(resolveImageExt('image/png', html)).toBeNull();
    expect(resolveImageExt('application/octet-stream', html)).toBeNull();
  });

  it('rejects mismatched image types and non-image declared types', () => {
    expect(resolveImageExt('image/png', jpeg)).toBeNull();
    expect(resolveImageExt('image/jpeg', webp)).toBeNull();
    expect(resolveImageExt('text/html', jpeg)).toBeNull();
    expect(resolveImageExt(undefined, jpeg)).toBeNull();
  });
});

import {
  evaluateImageLimits,
  MAX_IMAGE_BYTES,
  parseImageDimensions,
} from './image-content.policy.js';

/** T79 crafted headers: tiny files declaring huge dimensions. */
function pngHeader(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
function jpegHeader(width: number, height: number): Buffer {
  const sof = Buffer.alloc(19);
  sof[0] = 0xff; sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2); // segment length incl. length bytes
  sof[4] = 8; // precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3; // components
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof]);
}
function webpVp8x(width: number, height: number): Buffer {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'ascii'); b.write('WEBP', 8, 'ascii');
  b.write('VP8X', 12, 'ascii');
  b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(height - 1, 27, 3);
  return b;
}
function webpVp8l(width: number, height: number): Buffer {
  const b = Buffer.alloc(25);
  b.write('RIFF', 0, 'ascii'); b.write('WEBP', 8, 'ascii');
  b.write('VP8L', 12, 'ascii'); b[20] = 0x2f;
  b.writeUInt32LE(((height - 1) << 14) | (width - 1), 21);
  return b;
}
function webpVp8(width: number, height: number): Buffer {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'ascii'); b.write('WEBP', 8, 'ascii');
  b.write('VP8 ', 12, 'ascii');
  b[23] = 0x9d; b[24] = 0x01; b[25] = 0x2a;
  b.writeUInt16LE(width & 0x3fff, 26); b.writeUInt16LE(height & 0x3fff, 28);
  return b;
}

describe('T79 image dimension caps from header', () => {
  it('parses legitimate dimensions for PNG/JPEG/WebP variants', () => {
    expect(parseImageDimensions('png', pngHeader(4032, 3024))).toEqual({ width: 4032, height: 3024 });
    expect(parseImageDimensions('jpg', jpegHeader(800, 600))).toEqual({ width: 800, height: 600 });
    expect(parseImageDimensions('webp', webpVp8x(1024, 768))).toEqual({ width: 1024, height: 768 });
    expect(parseImageDimensions('webp', webpVp8l(640, 480))).toEqual({ width: 640, height: 480 });
    expect(parseImageDimensions('webp', webpVp8(320, 240))).toEqual({ width: 320, height: 240 });
    expect(evaluateImageLimits('png', pngHeader(4032, 3024)).ok).toBe(true);
  });

  it('rejects tiny files declaring huge dimensions (Arabic)', () => {
    for (const [ext, buf] of [
      ['png', pngHeader(60_000, 60_000)],
      ['jpg', jpegHeader(16_384, 16_384)], // sides at cap, 268MP > pixel cap
      ['webp', webpVp8x(100_000, 100_000)],
      ['webp', webpVp8l(16_384, 16_384)],
    ] as const) {
      const decision = evaluateImageLimits(ext, buf);
      expect(decision.ok).toBe(false);
      if (!decision.ok) expect(decision.messageAr).toMatch(/[؀-ۿ]/);
    }
  });

  it('rejects unreadable headers and oversize files', () => {
    // Magic bytes only, no SOF/IHDR: not a well-formed image.
    expect(parseImageDimensions('jpg', jpeg)).toBeNull();
    expect(evaluateImageLimits('jpg', jpeg).ok).toBe(false);
    expect(evaluateImageLimits('png', png).ok).toBe(false);
    const big = Buffer.concat([pngHeader(100, 100), Buffer.alloc(MAX_IMAGE_BYTES)]);
    const decision = evaluateImageLimits('png', big);
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.messageAr).toContain('5');
    expect(evaluateImageLimits('png', pngHeader(100, 100), MAX_IMAGE_BYTES + 1).ok).toBe(false);
  });
});
