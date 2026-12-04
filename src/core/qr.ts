import jsQR from 'jsqr';
import QRCode from 'qrcode';

export interface DetectedQrBox {
  text: string;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

function getBoundsFromLocation(location: NonNullable<ReturnType<typeof jsQR>>['location']) {
  const xs = [
    location.topLeftCorner.x,
    location.topRightCorner.x,
    location.bottomRightCorner.x,
    location.bottomLeftCorner.x,
  ];
  const ys = [
    location.topLeftCorner.y,
    location.topRightCorner.y,
    location.bottomRightCorner.y,
    location.bottomLeftCorner.y,
  ];
  const minX = Math.max(0, Math.floor(Math.min(...xs)));
  const maxX = Math.ceil(Math.max(...xs));
  const minY = Math.max(0, Math.floor(Math.min(...ys)));
  const maxY = Math.ceil(Math.max(...ys));
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function binarizeImageData(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 128,
  invert = false
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < src.length; i += 4) {
    const lum = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    const isLight = lum >= threshold;
    const val = (invert ? !isLight : isLight) ? 255 : 0;
    out[i] = val;
    out[i + 1] = val;
    out[i + 2] = val;
    out[i + 3] = 255;
  }
  return out;
}

function maskOutBox(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  bounds: DetectedQrBox['bounds'],
  pad = 8
): void {
  const x0 = Math.max(0, bounds.x - pad);
  const y0 = Math.max(0, bounds.y - pad);
  const x1 = Math.min(width, bounds.x + bounds.width + pad);
  const y1 = Math.min(height, bounds.y + bounds.height + pad);

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }
}

function cropRgba(
  src: Uint8ClampedArray,
  srcW: number,
  x0: number,
  y0: number,
  w: number,
  h: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcStart = ((y0 + y) * srcW + x0) * 4;
    const dstStart = y * w * 4;
    out.set(src.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return out;
}

export function detectAllQrBoxesInImageData(imageData: ImageData): DetectedQrBox[] {
  const { width, height } = imageData;
  const results: DetectedQrBox[] = [];
  const seenTexts = new Set<string>();

  const recordMatch = (
    code: NonNullable<ReturnType<typeof jsQR>>,
    offsetX = 0,
    offsetY = 0
  ) => {
    const bounds = getBoundsFromLocation(code.location);
    bounds.x += offsetX;
    bounds.y += offsetY;
    if (!seenTexts.has(code.data)) {
      seenTexts.add(code.data);
      results.push({ text: code.data, bounds });
    }
    return bounds;
  };

  // Pass 1: iterative multi-QR scan on full image copy
  const work = new Uint8ClampedArray(imageData.data);
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = jsQR(work, width, height, { inversionAttempts: 'attemptBoth' });
    if (!code || !code.data) break;
    const bounds = recordMatch(code, 0, 0);
    maskOutBox(work, width, height, bounds);
  }

  // Pass 2: overlapping region tiling (essential when multiple QRs sit side-by-side or inside dense screenshots)
  if (width >= 200 || height >= 200) {
    const gridConfigs = [
      [2, 1],
      [1, 2],
      [2, 2],
    ] as const;

    for (const [cols, rows] of gridConfigs) {
      const tileW = Math.ceil(width / cols);
      const tileH = Math.ceil(height / rows);
      const overlapX = Math.floor(tileW * 0.15);
      const overlapY = Math.floor(tileH * 0.15);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x0 = Math.max(0, c * tileW - overlapX);
          const y0 = Math.max(0, r * tileH - overlapY);
          const x1 = Math.min(width, (c + 1) * tileW + overlapX);
          const y1 = Math.min(height, (r + 1) * tileH + overlapY);
          const w = x1 - x0;
          const h = y1 - y0;
          if (w < 40 || h < 40) continue;

          const tileData = cropRgba(work, width, x0, y0, w, h);
          const code = jsQR(tileData, w, h, { inversionAttempts: 'attemptBoth' });
          if (code && code.data) {
            const bounds = recordMatch(code, x0, y0);
            maskOutBox(work, width, height, bounds);
          }
        }
      }
    }
  }

  // Pass 3: high-contrast binarization passes if nothing found yet (dark-mode / low-contrast QRs)
  if (results.length === 0) {
    for (const [threshold, invert] of [
      [140, false],
      [110, false],
      [128, true],
      [170, false],
    ] as const) {
      const bin = binarizeImageData(imageData.data, width, height, threshold, invert);
      const code = jsQR(bin, width, height, { inversionAttempts: 'attemptBoth' });
      if (code && code.data && !seenTexts.has(code.data)) {
        recordMatch(code, 0, 0);
        break;
      }
    }
  }

  return results;
}

export function decodeQrFromImageData(imageData: ImageData): string[] {
  return detectAllQrBoxesInImageData(imageData).map((b) => b.text);
}

export function decodeQrFromCanvas(canvas: HTMLCanvasElement): string[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const direct = decodeQrFromImageData(imageData);
  if (direct.length > 0) return direct;

  // Upscale small images/crops 2x for better finder pattern detection
  if (canvas.width < 360 || canvas.height < 360) {
    const up = document.createElement('canvas');
    up.width = Math.min(canvas.width * 2, 1600);
    up.height = Math.min(canvas.height * 2, 1600);
    const upCtx = up.getContext('2d', { willReadFrequently: true });
    if (upCtx) {
      upCtx.imageSmoothingEnabled = false;
      upCtx.drawImage(canvas, 0, 0, up.width, up.height);
      const upData = upCtx.getImageData(0, 0, up.width, up.height);
      return decodeQrFromImageData(upData);
    }
  }

  return [];
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải hình ảnh'));
    img.src = src;
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function loadDrawableFromSrc(
  src: string
): Promise<{ width: number; height: number; source: CanvasImageSource; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    if (src.startsWith('data:')) {
      const blob = dataUrlToBlob(src);
      const bmp = await createImageBitmap(blob);
      return {
        width: bmp.width,
        height: bmp.height,
        source: bmp,
        close: () => bmp.close(),
      };
    }
    if (src.startsWith('blob:')) {
      const resp = await fetch(src);
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      return {
        width: bmp.width,
        height: bmp.height,
        source: bmp,
        close: () => bmp.close(),
      };
    }
  }
  const img = await loadImageElement(src);
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    source: img,
  };
}

export async function decodeQrFromDataUrl(
  dataUrl: string,
  cropRect?: { x: number; y: number; width: number; height: number }
): Promise<string[]> {
  const drawable = await loadDrawableFromSrc(dataUrl);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];

    if (cropRect && cropRect.width > 4 && cropRect.height > 4) {
      const sx = Math.max(0, Math.floor(cropRect.x));
      const sy = Math.max(0, Math.floor(cropRect.y));
      const sw = Math.min(drawable.width - sx, Math.ceil(cropRect.width));
      const sh = Math.min(drawable.height - sy, Math.ceil(cropRect.height));
      canvas.width = Math.max(1, sw);
      canvas.height = Math.max(1, sh);
      ctx.drawImage(drawable.source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    } else {
      canvas.width = drawable.width;
      canvas.height = drawable.height;
      ctx.drawImage(drawable.source, 0, 0);
    }

    return decodeQrFromCanvas(canvas);
  } finally {
    drawable.close?.();
  }
}

export async function detectAllQrBoxesFastInDataUrl(
  dataUrl: string
): Promise<{ width: number; height: number; boxes: DetectedQrBox[] }> {
  const drawable = await loadDrawableFromSrc(dataUrl);
  try {
    const origW = drawable.width;
    const origH = drawable.height;
    // Scale down oversized 2K/4K screenshots to <= 1280px max side for fast non-blocking auto-detection
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(origW, origH, 1));
    const scanW = Math.max(1, Math.round(origW * scale));
    const scanH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = scanW;
    canvas.height = scanH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { width: origW, height: origH, boxes: [] };
    ctx.drawImage(drawable.source, 0, 0, scanW, scanH);

    const imageData = ctx.getImageData(0, 0, scanW, scanH);
    const results: DetectedQrBox[] = [];
    const seen = new Set<string>();

    // Fast single pass + 2x2 quadrants (no heavy full-frame binarization passes)
    const fullCode = jsQR(imageData.data, scanW, scanH, { inversionAttempts: 'attemptBoth' });
    if (fullCode?.data) {
      seen.add(fullCode.data);
      const b = getBoundsFromLocation(fullCode.location);
      results.push({
        text: fullCode.data,
        bounds: {
          x: Math.round(b.x / scale),
          y: Math.round(b.y / scale),
          width: Math.round(b.width / scale),
          height: Math.round(b.height / scale),
        },
      });
    }

    const tileW = Math.ceil(scanW / 2);
    const tileH = Math.ceil(scanH / 2);
    const ox = Math.floor(tileW * 0.12);
    const oy = Math.floor(tileH * 0.12);
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const x0 = Math.max(0, c * tileW - ox);
        const y0 = Math.max(0, r * tileH - oy);
        const x1 = Math.min(scanW, (c + 1) * tileW + ox);
        const y1 = Math.min(scanH, (r + 1) * tileH + oy);
        const w = x1 - x0;
        const h = y1 - y0;
        if (w < 40 || h < 40) continue;
        const tile = cropRgba(imageData.data, scanW, x0, y0, w, h);
        const code = jsQR(tile, w, h, { inversionAttempts: 'attemptBoth' });
        if (code?.data && !seen.has(code.data)) {
          seen.add(code.data);
          const b = getBoundsFromLocation(code.location);
          results.push({
            text: code.data,
            bounds: {
              x: Math.round((b.x + x0) / scale),
              y: Math.round((b.y + y0) / scale),
              width: Math.round(b.width / scale),
              height: Math.round(b.height / scale),
            },
          });
        }
      }
    }

    return { width: origW, height: origH, boxes: results };
  } finally {
    drawable.close?.();
  }
}

export async function detectAllQrBoxesInDataUrl(
  dataUrl: string
): Promise<{ width: number; height: number; boxes: DetectedQrBox[] }> {
  const drawable = await loadDrawableFromSrc(dataUrl);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = drawable.width;
    canvas.height = drawable.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { width: canvas.width, height: canvas.height, boxes: [] };
    ctx.drawImage(drawable.source, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      width: canvas.width,
      height: canvas.height,
      boxes: detectAllQrBoxesInImageData(imageData),
    };
  } finally {
    drawable.close?.();
  }
}

export async function decodeQrFromBlob(blob: Blob): Promise<string[]> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(bmp, 0, 0);
          return decodeQrFromCanvas(canvas);
        }
      } finally {
        bmp.close();
      }
    } catch {
      // Fallback below for SVG or unsupported bitmap formats
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await decodeQrFromDataUrl(objectUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateQrDataUrl(text: string, width = 260): Promise<string> {
  return QRCode.toDataURL(text, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0B1220',
      light: '#FFFFFF',
    },
  });
}

export async function generateQrSvg(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: 'svg',
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

export interface QrSheetItem {
  issuer: string;
  account: string;
  uri: string;
  secret: string;
}

export async function generateQrSheetPngDataUrl(items: QrSheetItem[]): Promise<string> {
  if (items.length === 0) {
    throw new Error('Không có tài khoản nào để xuất');
  }

  const cols = items.length === 1 ? 1 : items.length <= 4 ? 2 : 3;
  const rows = Math.ceil(items.length / cols);
  const cellW = 320;
  const cellH = 380;
  const pad = 28;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW + (cols + 1) * pad;
  canvas.height = rows * cellH + (rows + 1) * pad + 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // Background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Header
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('VaultKey 2FA — Backup QR Sheet', pad, 38);
  ctx.fillStyle = '#64748B';
  ctx.font = '13px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Exported ${items.length} account(s) • ${new Date().toLocaleString()}`,
    pad,
    58
  );

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cellW + pad);
    const y = 76 + pad + row * (cellH + pad);

    // Card background
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, cellW, cellH, 14);
    ctx.fill();
    ctx.stroke();

    // QR Image
    const qrDataUrl = await generateQrDataUrl(item.uri, 240);
    const qrImg = await loadImageElement(qrDataUrl);
    ctx.drawImage(qrImg, x + (cellW - 240) / 2, y + 18, 240, 240);

    // Issuer
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(item.issuer, 28), x + cellW / 2, y + 286);

    // Account
    ctx.fillStyle = '#475569';
    ctx.font = '13px system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(item.account, 34), x + cellW / 2, y + 310);

    // Secret key fallback
    ctx.fillStyle = '#0F766E';
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(truncateText(item.secret, 34), x + cellW / 2, y + 344);

    ctx.textAlign = 'left';
  }

  return canvas.toDataURL('image/png');
}

function truncateText(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1) + '…';
}
