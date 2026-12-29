/**
 * Pure zero-dependency PNG generator for FM Logistics Walkie-Talkie PWA icons.
 * Generates crisp anti-aliased RGBA PNG icons without native C++ dependencies
 * so it runs reliably on both Linux containers and Windows warehouse PCs.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUTPUT_DIR = path.resolve(process.cwd(), 'public');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// CRC32 lookup table for PNG chunks
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx < 0 || idx + 3 >= buf.length) return;
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function drawRoundedRectMask(nx, ny, half, radius) {
  const qx = Math.abs(nx) - (half - radius);
  const qy = Math.abs(ny) - (half - radius);
  const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  return dist;
}

function renderIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  // Safe-zone scaling: maskable keeps logo inside central ~72%
  const scale = maskable ? 0.72 : 0.92;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coords [-1, 1]
      const cx = (x + 0.5) / size * 2 - 1;
      const cy = (y + 0.5) / size * 2 - 1;

      // Full-bleed dark navy industrial background (#070B12)
      const bgR = 7, bgG = 11, bgB = 18;
      const idx = (y * size + x) * 4;
      buf[idx] = bgR;
      buf[idx + 1] = bgG;
      buf[idx + 2] = bgB;
      buf[idx + 3] = 255;

      // Subtle inner slate surface plate
      const px = cx / scale;
      const py = cy / scale;
      if (!maskable) {
        const plateDist = drawRoundedRectMask(cx, cy, 0.90, 0.34);
        if (plateDist < 0) {
          blendPixel(buf, size, x, y, 14, 20, 31, 1);
        }
        const borderAlpha = Math.max(0, 1 - Math.abs(plateDist) / (1.8 / size));
        if (Math.abs(plateDist) < 0.018) {
          blendPixel(buf, size, x, y, 30, 41, 59, borderAlpha);
        }
      } else {
        // Subtle radial dark vignette for maskable full-bleed feel
        const rad = Math.hypot(cx, cy);
        if (rad < 0.92) {
          blendPixel(buf, size, x, y, 14, 20, 31, (1 - rad / 0.92) * 0.65);
        }
      }

      // Shift emblem slightly upward for visual balance
      const ex = px;
      const ey = py + 0.02;
      const dist = Math.hypot(ex, ey);

      // Outer green radar ring
      const ring1 = Math.abs(dist - 0.62);
      if (ring1 < 0.032) {
        const a = (1 - ring1 / 0.032) * 0.38;
        blendPixel(buf, size, x, y, 34, 197, 94, a);
      }

      // Inner green PTT ring
      const ring2 = Math.abs(dist - 0.48);
      if (ring2 < 0.024) {
        const a = (1 - ring2 / 0.024) * 0.85;
        blendPixel(buf, size, x, y, 34, 197, 94, a);
      }

      // Dark center button disc
      if (dist < 0.44) {
        blendPixel(buf, size, x, y, 16, 25, 39, 0.92);
      }

      // FM Logistics bold red roof/chevron emblem (#E30613)
      const dy = ey + 0.08;
      const ax = Math.abs(ex);
      // Outer red triangle chevron stroke
      const roofTop = -0.34;
      const slope = 1.15;
      const yOuter = roofTop + ax * slope;
      if (ax < 0.34 && dy >= yOuter && dy <= yOuter + 0.115 && dy <= 0.10) {
        blendPixel(buf, size, x, y, 227, 6, 19, 1);
      }
      // Inner red chevron accent
      const innerTop = -0.14;
      const yInner = innerTop + ax * slope;
      if (ax < 0.22 && dy >= yInner && dy <= yInner + 0.085 && dy <= 0.10) {
        blendPixel(buf, size, x, y, 227, 6, 19, 0.95);
      }

      // Bottom safety-green radio transmit bar
      if (Math.abs(ex) < 0.21 && Math.abs(ey - 0.21) < 0.042) {
        const edge = Math.max(Math.abs(ex) - 0.175, Math.abs(ey - 0.21) - 0.015);
        const alpha = edge <= 0 ? 1 : Math.max(0, 1 - edge / 0.03);
        blendPixel(buf, size, x, y, 34, 197, 94, alpha);
      }
    }
  }

  return encodePNG(size, size, buf);
}

const files = [
  { name: 'pwa-192x192.png', size: 192, maskable: false },
  { name: 'pwa-512x512.png', size: 512, maskable: false },
  { name: 'pwa-maskable-512x512.png', size: 512, maskable: true },
  { name: 'apple-touch-icon.png', size: 180, maskable: false },
];

for (const file of files) {
  const png = renderIcon(file.size, file.maskable);
  fs.writeFileSync(path.join(OUTPUT_DIR, file.name), png);
  console.log(`Generated public/${file.name} (${file.size}x${file.size}, ${png.length} bytes)`);
}
