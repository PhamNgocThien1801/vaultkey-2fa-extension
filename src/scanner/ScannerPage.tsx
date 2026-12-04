import { Check, ClipboardPaste, Monitor, QrCode, ShieldCheck, Upload } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { parseAnyImportText } from '../core/backup';
import {
  decodeQrFromBlob,
  decodeQrFromDataUrl,
  detectAllQrBoxesFastInDataUrl,
  type DetectedQrBox,
} from '../core/qr';
import type { ParsedOtpInput } from '../core/types';

const PENDING_SCAN_KEY = 'vaultkey_pending_scan_screenshot_v1';

export const ScannerPage: React.FC = () => {
  const [screenshotUrl, setScreenshotUrl] = useState<string>('');
  const [imgDim, setImgDim] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [boxes, setBoxes] = useState<DetectedQrBox[]>([]);
  const [parsedEntries, setParsedEntries] = useState<ParsedOtpInput[]>([]);
  const [status, setStatus] = useState<{ kind: 'info' | 'ok' | 'err'; text: string } | null>(null);

  const imgRef = useRef<HTMLImageElement>(null);
  const [dragRect, setDragRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const dragRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const loadScreenshot = useCallback(async (dataUrl: string) => {
    setScreenshotUrl(dataUrl);
    setParsedEntries([]);
    setBoxes([]);
    setStatus({ kind: 'info', text: 'Đang tự động tìm mã QR trong ảnh màn hình...' });
    try {
      const { width, height, boxes: detected } = await detectAllQrBoxesFastInDataUrl(dataUrl);
      setImgDim({ width, height });
      setBoxes(detected);
      if (detected.length > 0) {
        setStatus({
          kind: 'ok',
          text: `Đã tự tìm thấy ${detected.length} mã QR! Bấm vào khung xanh hoặc kéo chọn vùng khác.`,
        });
      } else {
        setStatus({
          kind: 'info',
          text: 'Hãy kéo chuột khoanh vùng xung quanh mã QR trên ảnh bên dưới.',
        });
      }
    } catch {
      setStatus({ kind: 'info', text: 'Hãy kéo chuột khoanh vùng quanh mã QR.' });
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    chrome.storage.session.get(PENDING_SCAN_KEY).then((res) => {
      const pending = res[PENDING_SCAN_KEY];
      if (typeof pending === 'string' && pending.startsWith('data:image/')) {
        void chrome.storage.session.remove(PENDING_SCAN_KEY);
        void loadScreenshot(pending);
      }
    });
  }, [loadScreenshot]);

  const handleDecodedTexts = async (texts: string[]) => {
    if (texts.length === 0) {
      setStatus({ kind: 'err', text: 'Không đọc được mã QR từ vùng/ảnh vừa chọn.' });
      return;
    }
    const entries: ParsedOtpInput[] = [];
    const errs: string[] = [];
    for (const t of texts) {
      const res = await parseAnyImportText(t);
      entries.push(...res.entries);
      errs.push(...res.errors);
    }
    if (entries.length === 0) {
      setStatus({ kind: 'err', text: errs[0] || 'Mã QR này không phải mã 2FA (otpauth://).' });
      return;
    }
    setParsedEntries(entries);
    setStatus({ kind: 'ok', text: `Đã giải mã thành công ${entries.length} tài khoản 2FA!` });
  };

  const handleCaptureScreenDisplayMedia = async () => {
    setStatus(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'never' } as MediaTrackConstraints,
        audio: false,
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((r) => setTimeout(r, 180));

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1920;
      canvas.height = video.videoHeight || 1080;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

      stream.getTracks().forEach((tr) => tr.stop());
      const dataUrl = canvas.toDataURL('image/png');
      await loadScreenshot(dataUrl);
    } catch (err) {
      setStatus({
        kind: 'err',
        text:
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Bạn đã huỷ chọn màn hình chia sẻ.'
            : 'Không thể chụp màn hình từ trình duyệt. Bạn có thể bấm Win+Shift+S rồi Ctrl+V dán ảnh vào đây.',
      });
    }
  };

  const handleFileOrBlob = async (blob: Blob) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void loadScreenshot(reader.result);
      }
    };
    reader.readAsDataURL(blob);

    // Also try immediate full decode
    const texts = await decodeQrFromBlob(blob);
    if (texts.length > 0) {
      await handleDecodedTexts(texts);
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) {
            e.preventDefault();
            void handleFileOrBlob(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const handleConfirmSave = async () => {
    if (parsedEntries.length === 0) return;
    const res = (await chrome.runtime.sendMessage({
      type: 'SAVE_SCANNED_ACCOUNTS',
      payload: { entries: parsedEntries },
    })) as { addedCount?: number; updatedCount?: number };

    setStatus({
      kind: 'ok',
      text: `✓ Đã lưu ${res.addedCount ?? parsedEntries.length} mới, cập nhật ${res.updatedCount ?? 0} tài khoản vào VaultKey!`,
    });
    setParsedEntries([]);
  };

  return (
    <div style={{ minHeight: '100vh', padding: '22px 24px', maxWidth: 1100, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 18,
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border)',
          borderRadius: 14,
          padding: '14px 18px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ShieldCheck size={24} color="var(--accent)" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Trình Quét Mã QR 2FA Toàn Màn Hình</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Dùng được trên mọi trang web, file PDF, Zalo/Telegram hoặc dán ảnh chụp màn hình (Ctrl+V)
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={handleCaptureScreenDisplayMedia}>
            <Monitor size={15} /> Chụp màn hình / cửa sổ bất kỳ
          </button>
          <label className="btn btn-outline">
            <Upload size={14} /> Chọn file ảnh QR
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileOrBlob(f);
              }}
            />
          </label>
          <button
            className="btn btn-outline"
            onClick={() => window.open(chrome.runtime.getURL('vault.html'), '_self')}
          >
            Mở Kho 2FA
          </button>
        </div>
      </div>

      {status && (
        <div
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            background:
              status.kind === 'ok'
                ? 'var(--accent-soft)'
                : status.kind === 'err'
                  ? 'var(--danger-soft)'
                  : 'var(--bg-secondary)',
            color:
              status.kind === 'ok'
                ? 'var(--accent)'
                : status.kind === 'err'
                  ? '#fca5a5'
                  : 'var(--text-primary)',
            border: '1px solid var(--border)',
          }}
        >
          {status.text}
        </div>
      )}

      {parsedEntries.length > 0 && (
        <div
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--accent)',
            borderRadius: 14,
            padding: 16,
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <strong style={{ color: 'var(--accent)' }}>
              Sẵn sàng lưu {parsedEntries.length} tài khoản 2FA:
            </strong>
            {parsedEntries.map((e, i) => (
              <div key={i} style={{ fontSize: 13 }}>
                • <strong>{e.issuer}</strong> — {e.account}
              </div>
            ))}
          </div>
          <button className="btn btn-primary" onClick={handleConfirmSave}>
            <Check size={15} /> Lưu vào VaultKey ngay
          </button>
        </div>
      )}

      {screenshotUrl ? (
        <div
          style={{
            position: 'relative',
            display: 'inline-block',
            maxWidth: '100%',
            userSelect: 'none',
            borderRadius: 12,
            overflow: 'hidden',
            border: '1px solid var(--border-strong)',
            cursor: 'crosshair',
          }}
          onMouseDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            dragStartRef.current = { x, y };
            const initRect = { x, y, w: 0, h: 0 };
            dragRectRef.current = initRect;
            setDragRect(initRect);
          }}
          onMouseMove={(e) => {
            if (!dragStartRef.current) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
            const curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
            const sx = dragStartRef.current.x;
            const sy = dragStartRef.current.y;
            const nextRect = {
              x: Math.min(sx, curX),
              y: Math.min(sy, curY),
              w: Math.abs(curX - sx),
              h: Math.abs(curY - sy),
            };
            dragRectRef.current = nextRect;
            setDragRect(nextRect);
          }}
          onMouseUp={async () => {
            const current = dragRectRef.current;
            dragStartRef.current = null;
            dragRectRef.current = null;
            setDragRect(null);
            if (!current || current.w < 16 || current.h < 16 || !imgRef.current) return;

            const renderedW = imgRef.current.clientWidth || 1;
            const renderedH = imgRef.current.clientHeight || 1;
            const natW = imgDim.width || imgRef.current.naturalWidth || renderedW;
            const natH = imgDim.height || imgRef.current.naturalHeight || renderedH;
            const sx = natW / renderedW;
            const sy = natH / renderedH;

            const texts = await decodeQrFromDataUrl(screenshotUrl, {
              x: current.x * sx,
              y: current.y * sy,
              width: current.w * sx,
              height: current.h * sy,
            });
            await handleDecodedTexts(texts);
          }}
        >
          <img
            ref={imgRef}
            src={screenshotUrl}
            alt="Screen Capture"
            draggable={false}
            style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
          />

          {imgRef.current &&
            boxes.map((b, idx) => {
              const natW = imgDim.width || imgRef.current!.naturalWidth || 1;
              const natH = imgDim.height || imgRef.current!.naturalHeight || 1;
              const leftPct = (b.bounds.x / natW) * 100;
              const topPct = (b.bounds.y / natH) * 100;
              const widthPct = (b.bounds.width / natW) * 100;
              const heightPct = (b.bounds.height / natH) * 100;
              return (
                <button
                  key={idx}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDecodedTexts([b.text]);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    width: `${widthPct}%`,
                    height: `${heightPct}%`,
                    border: '3px solid #10b981',
                    background: 'rgba(16, 185, 129, 0.2)',
                    borderRadius: 8,
                    cursor: 'pointer',
                  }}
                  title="Bấm để thêm mã QR này"
                />
              );
            })}

          {dragRect && (
            <div
              style={{
                position: 'absolute',
                left: dragRect.x,
                top: dragRect.y,
                width: dragRect.w,
                height: dragRect.h,
                border: '2px dashed #34d399',
                background: 'rgba(16, 185, 129, 0.16)',
                pointerEvents: 'none',
              }}
            />
          )}
        </div>
      ) : (
        <div
          style={{
            background: 'var(--bg-secondary)',
            border: '2px dashed var(--border-strong)',
            borderRadius: 16,
            padding: '54px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <QrCode size={46} color="var(--accent)" />
          <div style={{ fontSize: 16, fontWeight: 700 }}>Chọn cách quét mã QR</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 480 }}>
            Bấm <strong>"Chụp màn hình / cửa sổ bất kỳ"</strong> ở trên để quét QR từ bất kỳ cửa sổ hoặc tab nào, hoặc chụp vùng màn hình bằng <strong>Win + Shift + S</strong> rồi bấm <strong>Ctrl + V</strong> ngay tại đây.
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button className="btn btn-primary" onClick={handleCaptureScreenDisplayMedia}>
              <Monitor size={15} /> Chụp màn hình / cửa sổ
            </button>
            <span className="pill" style={{ padding: '7px 12px', fontSize: 12 }}>
              <ClipboardPaste size={14} /> Hoặc Ctrl+V dán ảnh
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
