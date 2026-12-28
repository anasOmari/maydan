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
