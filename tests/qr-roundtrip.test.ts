import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { decodeQrFromImageData, detectAllQrBoxesInImageData } from '../src/core/qr';

function renderQrMatrixToRgba(
  text: string,
  moduleSize = 6,
  marginModules = 4,
  invert = false
): { width: number; height: number; data: Uint8ClampedArray } {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const totalModules = count + marginModules * 2;
  const width = totalModules * moduleSize;
  const height = totalModules * moduleSize;
  const data = new Uint8ClampedArray(width * height * 4);

  const fg = invert ? 255 : 0;
  const bg = invert ? 0 : 255;

  for (let y = 0; y < height; y++) {
    const my = Math.floor(y / moduleSize) - marginModules;
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(x / moduleSize) - marginModules;
      const isDark =
        mx >= 0 && my >= 0 && mx < count && my < count && qr.modules.get(my, mx);
      const val = isDark ? fg : bg;
      const idx = (y * width + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('QR Generation & Multi-Pass Decoding Round-Trip', () => {
  it('decodes standard and inverted dark-mode QR codes', () => {
    const uri = 'otpauth://totp/Google:thien@gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=Google';

    const normal = renderQrMatrixToRgba(uri, 6, 4, false);
    const decodedNormal = decodeQrFromImageData(normal as unknown as ImageData);
    expect(decodedNormal).toEqual([uri]);

    const inverted = renderQrMatrixToRgba(uri, 6, 4, true);
    const decodedInverted = decodeQrFromImageData(inverted as unknown as ImageData);
    expect(decodedInverted).toEqual([uri]);
  });

  it('detects multiple QR codes in a single composite image', () => {
    const uri1 = 'otpauth://totp/GitHub:u1?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
    const uri2 = 'otpauth://totp/Shopee:u2?secret=GEZDGNBVGY3TQOJQ&issuer=Shopee';

    const q1 = renderQrMatrixToRgba(uri1, 5, 4, false);
    const q2 = renderQrMatrixToRgba(uri2, 5, 4, false);

    const gap = 30;
    const totalW = q1.width + gap + q2.width;
    const totalH = Math.max(q1.height, q2.height);
    const canvasData = new Uint8ClampedArray(totalW * totalH * 4).fill(255);

    for (let y = 0; y < q1.height; y++) {
      for (let x = 0; x < q1.width; x++) {
        const s = (y * q1.width + x) * 4;
        const d = (y * totalW + x) * 4;
        canvasData[d] = q1.data[s];
        canvasData[d + 1] = q1.data[s + 1];
        canvasData[d + 2] = q1.data[s + 2];
      }
    }
    for (let y = 0; y < q2.height; y++) {
      for (let x = 0; x < q2.width; x++) {
        const s = (y * q2.width + x) * 4;
        const d = (y * totalW + (q1.width + gap + x)) * 4;
        canvasData[d] = q2.data[s];
        canvasData[d + 1] = q2.data[s + 1];
        canvasData[d + 2] = q2.data[s + 2];
      }
    }

    const boxes = detectAllQrBoxesInImageData({
      width: totalW,
      height: totalH,
      data: canvasData,
    } as unknown as ImageData);

    const decodedTexts = boxes.map((b) => b.text).sort();
    expect(decodedTexts).toEqual([uri1, uri2].sort());
  });
});
