import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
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
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, idx, r, g, b, a) {
  const srcA = a / 255;
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function sdfRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

function sdfShield(nx, ny) {
  // Normalized coordinates [-1, 1]
  // Shield top at -0.78, side edges at +-0.68, curve down to tip at +0.84
  const yTop = -0.76;
  const yShoulder = -0.58;
  const yMid = 0.08;
  const yTip = 0.84;

  if (ny < yTop - 0.1 || ny > yTip + 0.1) {
    return 1;
  }
  const ax = Math.abs(nx);
  let halfW;
  if (ny <= yShoulder) {
    const t = Math.max(0, (ny - yTop) / (yShoulder - yTop));
    halfW = 0.68 * (0.85 + 0.15 * Math.sin(t * Math.PI * 0.5));
  } else if (ny <= yMid) {
    halfW = 0.68 - 0.06 * ((ny - yShoulder) / (yMid - yShoulder));
  } else {
    const t = Math.min(1, (ny - yMid) / (yTip - yMid));
    halfW = 0.62 * Math.pow(1 - t, 0.82);
  }
  const dX = ax - halfW;
  const dYTop = yTop - ny;
  const dYBot = ny - yTip;
  return Math.max(dX, dYTop, dYBot);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      // Outer rounded squircle container
      const dBox = sdfRoundedRect(
        px,
        py,
        scale / 2,
        scale / 2,
        scale * 0.46,
        scale * 0.46,
        scale * 0.22
      );
      const aaBox = Math.max(0, Math.min(1, 0.7 - dBox));
      if (aaBox > 0) {
        const grad = (x + y) / (2 * size);
        // Deep slate-emerald to vibrant cyan-emerald gradient
        const r = Math.round(10 + grad * 12);
        const g = Math.round(38 + grad * 72);
        const b = Math.round(48 + grad * 52);
        blendPixel(rgba, idx, r, g, b, Math.round(aaBox * 255));
      }

      // Shield outline / body in center
      const nx = (px - scale / 2) / (scale * 0.42);
      const ny = (py - scale / 2) / (scale * 0.42);
      const dShield = sdfShield(nx, ny);
      const dShieldPx = dShield * (scale * 0.42);

      // Glowing emerald shield fill
      const aaShield = Math.max(0, Math.min(1, 0.7 - dShieldPx));
      if (aaShield > 0) {
        const sg = (ny + 0.8) / 1.6;
        const r = Math.round(16 + (1 - sg) * 18);
        const g = Math.round(185 + (1 - sg) * 35);
        const b = Math.round(129 + (1 - sg) * 35);
        blendPixel(rgba, idx, r, g, b, Math.round(aaShield * 255));
      }

      // Crisp dark-teal inner shield cut + QR/keyhole motif
      const dInner = (dShield + 0.14) * (scale * 0.42);
      const aaInner = Math.max(0, Math.min(1, 0.7 - dInner));
      if (aaInner > 0) {
        blendPixel(rgba, idx, 9, 28, 36, Math.round(aaInner * 235));
      }

      // Keyhole / 2x2 QR finder blocks inside the shield
      const qUnit = scale * 0.085;
      const cx = scale / 2;
      const cy = scale / 2 - scale * 0.01;
      const blocks = [
        [cx - qUnit * 1.15, cy - qUnit * 1.15, qUnit * 0.85, qUnit * 0.85], // top-left
        [cx + qUnit * 1.15, cy - qUnit * 1.15, qUnit * 0.85, qUnit * 0.85], // top-right
        [cx - qUnit * 1.15, cy + qUnit * 1.15, qUnit * 0.85, qUnit * 0.85], // bottom-left
        [cx + qUnit * 1.15, cy + qUnit * 1.15, qUnit * 0.55, qUnit * 0.55], // bottom-right accent
      ];
      for (let bi = 0; bi < blocks.length; bi++) {
        const [bx, by, bw, bh] = blocks[bi];
        const db = sdfRoundedRect(px, py, bx, by, bw, bh, Math.max(1, scale * 0.02));
        const aab = Math.max(0, Math.min(1, 0.7 - db));
        if (aab > 0) {
          if (bi === 3) {
            blendPixel(rgba, idx, 52, 211, 153, Math.round(aab * 255));
          } else {
            blendPixel(rgba, idx, 240, 253, 248, Math.round(aab * 255));
          }
        }
      }
    }
  }

  return encodePng(size, size, rgba);
}

const outDir = path.resolve('public/icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated extension icons in public/icons');
