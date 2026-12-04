import { parseAnyImportText } from '../core/backup';
import {
  decodeQrFromDataUrl,
  detectAllQrBoxesFastInDataUrl,
  loadDrawableFromSrc,
  type DetectedQrBox,
} from '../core/qr';
import type { ParsedOtpInput } from '../core/types';

declare global {
  interface Window {
    __VK_SCAN_SCREENSHOT__?: string;
    __VK_SCAN_CLEANUP__?: () => void;
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mountDirectOverlay(): boolean {
  const screenshotUrl = window.__VK_SCAN_SCREENSHOT__;
  delete window.__VK_SCAN_SCREENSHOT__;

  // Clean up any previous overlay instance (even from an older extension version before reload!)
  try {
    window.__VK_SCAN_CLEANUP__?.();
  } catch {
    // ignore
  }
  document.getElementById('vaultkey-qr-scanner-host')?.remove();

  if (!screenshotUrl || !screenshotUrl.startsWith('data:image/')) {
    return false;
  }

  let host: HTMLDivElement | null = null;
  let root: ShadowRoot | null = null;
  let imageWidth = window.innerWidth * (window.devicePixelRatio || 1);
  let imageHeight = window.innerHeight * (window.devicePixelRatio || 1);
  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let pendingEntries: ParsedOtpInput[] = [];

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    host?.remove();
    host = null;
    root = null;
    pendingEntries = [];
    if (window.__VK_SCAN_CLEANUP__ === cleanup) {
      delete window.__VK_SCAN_CLEANUP__;
    }
  };
  window.__VK_SCAN_CLEANUP__ = cleanup;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
    }
  };

  const renderDetectedBoxes = (boxes: DetectedQrBox[]) => {
    if (!root) return;
    const slot = root.getElementById('vk-detected-slot');
    const hint = root.getElementById('vk-topbar-hint');
    if (!slot) return;

    const scaleX = imageWidth / Math.max(1, window.innerWidth);
    const scaleY = imageHeight / Math.max(1, window.innerHeight);

    if (hint) {
      hint.textContent =
        boxes.length > 0
          ? `Đã tự phát hiện ${boxes.length} mã QR! Bấm vào khung xanh hoặc kéo chọn vùng khác.`
          : 'Kéo chuột quanh mã QR trên màn hình để quét 2FA';
    }

    slot.innerHTML = boxes
      .map((b, idx) => {
        const left = b.bounds.x / scaleX;
        const top = b.bounds.y / scaleY;
        const width = b.bounds.width / scaleX;
        const height = b.bounds.height / scaleY;
        const isOtp =
          b.text.startsWith('otpauth://') || b.text.startsWith('otpauth-migration://');
        return `
          <button
            class="vk-detected-box ${isOtp ? 'otp' : ''}"
            data-box-idx="${idx}"
            style="left:${Math.max(0, left - 6)}px; top:${Math.max(0, top - 6)}px; width:${width + 12}px; height:${height + 12}px;"
            title="Bấm để thêm mã QR này"
          >
            <span class="vk-detected-tag">
              ${isOtp ? '✓ Tìm thấy QR 2FA — Bấm để thêm' : 'QR phát hiện — Bấm để kiểm tra'}
            </span>
          </button>
        `;
      })
      .join('');

    slot.querySelectorAll<HTMLButtonElement>('.vk-detected-box').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.stopPropagation());
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-box-idx'));
        const box = boxes[idx];
        if (box) {
          await handleDecodedTexts([box.text]);
        }
      });
    });
  };

  const showPreviewModal = (entries: ParsedOtpInput[], errorMsg?: string) => {
    const slot = root?.getElementById('vk-modal-slot');
    if (!slot) return;
    pendingEntries = entries;

    if (errorMsg || entries.length === 0) {
      slot.innerHTML = `
        <div class="vk-modal" id="vk-modal">
          <h3 style="color:#f87171;">Không đọc được mã QR 2FA</h3>
          <p>${escapeHtml(errorMsg || 'Vùng đã chọn không chứa mã QR otpauth:// hợp lệ. Hãy kéo rộng hơn một chút quanh viền trắng của mã QR.')}</p>
          <div class="vk-actions">
            <button class="vk-btn vk-btn-secondary" id="vk-retry">Thử quét lại</button>
            <button class="vk-btn vk-btn-primary" id="vk-close-err">Đóng</button>
          </div>
        </div>
      `;
      slot.querySelector('#vk-modal')?.addEventListener('mousedown', (e) => e.stopPropagation());
      slot.querySelector('#vk-retry')?.addEventListener('click', () => {
        slot.innerHTML = '';
      });
      slot.querySelector('#vk-close-err')?.addEventListener('click', cleanup);
      return;
    }

    slot.innerHTML = `
      <div class="vk-modal" id="vk-modal">
        <h3>Xác nhận thêm ${entries.length} tài khoản 2FA</h3>
        <p>Kiểm tra thông tin đã giải mã từ mã QR trước khi lưu vào VaultKey:</p>
        <div class="vk-preview-list">
          ${entries
            .map(
              (item) => `
              <div class="vk-preview-item">
                <div class="vk-preview-issuer">${escapeHtml(item.issuer)}</div>
                <div class="vk-preview-acc">${escapeHtml(item.account)}</div>
                <div class="vk-preview-meta">${item.type.toUpperCase()} • ${item.digits} số • ${item.algorithm} • Khoá: ${escapeHtml(item.secret.slice(0, 6))}••••</div>
              </div>
            `
            )
            .join('')}
        </div>
        <div class="vk-actions">
          <button class="vk-btn vk-btn-secondary" id="vk-rescan">Quét lại</button>
          <button class="vk-btn vk-btn-primary" id="vk-confirm-save">Lưu vào VaultKey</button>
        </div>
      </div>
    `;

    slot.querySelector('#vk-modal')?.addEventListener('mousedown', (e) => e.stopPropagation());
    slot.querySelector('#vk-rescan')?.addEventListener('click', () => {
      slot.innerHTML = '';
    });
    slot.querySelector('#vk-confirm-save')?.addEventListener('click', async () => {
      const resp = (await chrome.runtime.sendMessage({
        type: 'SAVE_SCANNED_ACCOUNTS',
        payload: { entries: pendingEntries },
      })) as { addedCount?: number; updatedCount?: number } | undefined;

      const added = resp?.addedCount ?? pendingEntries.length;
      const updated = resp?.updatedCount ?? 0;
      cleanup();

      await chrome.runtime.sendMessage({
        type: 'TOAST_NOTIFY',
        payload: {
          message:
            updated > 0
              ? `✓ Đã lưu ${added} mới, cập nhật ${updated} tài khoản 2FA`
              : `✓ Đã thêm ${added} tài khoản 2FA thành công`,
          kind: 'success',
        },
      });
    });
  };

  const handleDecodedTexts = async (texts: string[]) => {
    if (texts.length === 0) {
      showPreviewModal([], 'Không tìm thấy mã QR trong vùng vừa chọn.');
      return;
    }

    const parsedAll: ParsedOtpInput[] = [];
    const errors: string[] = [];
    for (const raw of texts) {
      const res = await parseAnyImportText(raw);
      parsedAll.push(...res.entries);
      errors.push(...res.errors);
    }

    if (parsedAll.length === 0) {
      showPreviewModal([], errors[0] || `QR không phải định dạng 2FA (${texts[0].slice(0, 60)})`);
      return;
    }
    showPreviewModal(parsedAll);
  };

  host = document.createElement('div');
  host.id = 'vaultkey-qr-scanner-host';
  host.style.cssText =
    'position:fixed !important; inset:0 !important; z-index:2147483647 !important; pointer-events:auto !important; display:block !important;';
  root = host.attachShadow({ mode: 'open' });

  root.innerHTML = `
    <style>
      :host { all: initial; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; }
      * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
      .vk-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(2, 6, 23, 0.45);
        cursor: crosshair;
        user-select: none;
      }
      .vk-topbar {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        gap: 12px;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(52, 211, 153, 0.4);
        border-radius: 999px;
        padding: 8px 14px 8px 18px;
        font-size: 13px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
        z-index: 5;
        cursor: default;
        max-width: 92vw;
      }
      .vk-badge {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 10px #10b981;
        flex-shrink: 0;
      }
      .vk-cancel {
        background: rgba(148, 163, 184, 0.2);
        color: #e2e8f0;
        border: none;
        border-radius: 999px;
        padding: 4px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        flex-shrink: 0;
      }
      .vk-cancel:hover { background: rgba(239, 68, 68, 0.35); color: #fff; }
      .vk-selection {
        position: fixed;
        border: 2px dashed #34d399;
        background: rgba(16, 185, 129, 0.14);
        box-shadow: 0 0 0 9999px rgba(2, 6, 23, 0.35);
        pointer-events: none;
        display: none;
        z-index: 3;
      }
      .vk-detected-box {
        position: fixed;
        border: 3px solid #10b981;
        background: rgba(16, 185, 129, 0.14);
        border-radius: 10px;
        cursor: pointer;
        z-index: 4;
        padding: 0;
        box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.22);
        transition: transform 0.12s ease;
      }
      .vk-detected-box:hover {
        transform: scale(1.02);
        background: rgba(16, 185, 129, 0.24);
      }
      .vk-detected-tag {
        position: absolute;
        bottom: calc(100% + 8px);
        left: 50%;
        transform: translateX(-50%);
        white-space: nowrap;
        background: #059669;
        color: #fff;
        font-size: 12px;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 999px;
        box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
      }
      .vk-modal {
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: min(420px, 92vw);
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(52, 211, 153, 0.45);
        border-radius: 16px;
        padding: 18px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
        z-index: 10;
        cursor: default;
      }
      .vk-modal h3 { margin: 0 0 6px; font-size: 16px; color: #34d399; }
      .vk-modal p { margin: 0 0 12px; font-size: 13px; color: #94a3b8; }
      .vk-preview-list {
        max-height: 220px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-bottom: 14px;
      }
      .vk-preview-item {
        background: #1e293b;
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 10px;
        padding: 10px 12px;
      }
      .vk-preview-issuer { font-size: 14px; font-weight: 700; color: #f8fafc; }
      .vk-preview-acc { font-size: 12px; color: #cbd5e1; margin-top: 2px; }
      .vk-preview-meta { font-size: 11px; color: #64748b; margin-top: 4px; font-family: monospace; }
      .vk-actions { display: flex; justify-content: flex-end; gap: 8px; }
      .vk-btn {
        border: none;
        border-radius: 8px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .vk-btn-secondary { background: #1e293b; color: #cbd5e1; }
      .vk-btn-primary { background: #10b981; color: #022c22; }
      .vk-btn-primary:hover { background: #34d399; }
    </style>
    <div class="vk-backdrop" id="vk-backdrop">
      <div class="vk-topbar" id="vk-topbar">
        <span class="vk-badge"></span>
        <span id="vk-topbar-hint">Kéo chuột quanh mã QR trên màn hình để quét 2FA</span>
        <button class="vk-cancel" id="vk-cancel-btn">Huỷ (ESC)</button>
      </div>
      <div class="vk-selection" id="vk-selection"></div>
      <div id="vk-detected-slot"></div>
      <div id="vk-modal-slot"></div>
    </div>
  `;

  const mountTarget = document.documentElement || document.body;
  if (!mountTarget) return false;
  mountTarget.appendChild(host);
  window.addEventListener('keydown', onKeyDown, true);

  const backdrop = root.getElementById('vk-backdrop')!;
  const selBox = root.getElementById('vk-selection')!;
  const cancelBtn = root.getElementById('vk-cancel-btn')!;
  const topbar = root.getElementById('vk-topbar')!;

  cancelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanup();
  });
  topbar.addEventListener('mousedown', (e) => e.stopPropagation());

  backdrop.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    selBox.style.display = 'block';
    selBox.style.left = `${startX}px`;
    selBox.style.top = `${startY}px`;
    selBox.style.width = '0px';
    selBox.style.height = '0px';
  });

  backdrop.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);
    selBox.style.left = `${x}px`;
    selBox.style.top = `${y}px`;
    selBox.style.width = `${w}px`;
    selBox.style.height = `${h}px`;
  });

  backdrop.addEventListener('mouseup', async (e) => {
    if (!isDragging) return;
    isDragging = false;
    selBox.style.display = 'none';

    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);

    if (w < 16 || h < 16) return;

    const scaleX = imageWidth / Math.max(1, window.innerWidth);
    const scaleY = imageHeight / Math.max(1, window.innerHeight);

    try {
      const texts = await decodeQrFromDataUrl(screenshotUrl, {
        x: x * scaleX,
        y: y * scaleY,
        width: w * scaleX,
        height: h * scaleY,
      });
      await handleDecodedTexts(texts);
    } catch (err) {
      showPreviewModal(
        [],
        err instanceof Error ? err.message : 'Lỗi khi cắt ảnh QR từ màn hình.'
      );
    }
  });

  // Resolve exact screenshot dimensions & auto-detect QR asynchronously
  loadDrawableFromSrc(screenshotUrl)
    .then((d) => {
      imageWidth = d.width;
      imageHeight = d.height;
      d.close?.();
      return detectAllQrBoxesFastInDataUrl(screenshotUrl);
    })
    .then(({ boxes }) => renderDetectedBoxes(boxes))
    .catch(() => renderDetectedBoxes([]));

  return true;
}

mountDirectOverlay();
