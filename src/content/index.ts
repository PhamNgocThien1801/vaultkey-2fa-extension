import { formatOtpCode } from '../core/otp';
import type { CandidateWithCode, PageMatchResponse, TabMessage } from '../shared/messaging';
import {
  extractLoginIdentifiersFromContainer,
  extractPageIdentifiers,
  extractPageVisibleText,
  fillOtpTarget,
  findOtpInputTargets,
  hasInvalidOtpError,
  isTargetEmpty,
  type OtpTarget,
} from './otp-dom';

const EMAIL_TEXT_RE = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/;
const LOCAL_HINT_STORAGE_KEY = '__vk_2fa_last_login_hints_v1';

let lastUrl = location.href;
let scanTimer: number | null = null;
let inputHintTimer: number | null = null;
let lastHintSignature = '';
let lastHintSentAt = 0;
let latestLocalHints: Array<{
  identifier: string;
  timestamp: number;
  source: 'input' | 'submit' | 'click-account' | 'url';
}> = [];

const filledState = new WeakMap<HTMLInputElement, { stepKey: string; entryId: string }>();

let shadowHost: HTMLDivElement | null = null;
let shadowRoot: ShadowRoot | null = null;
let activeAnchorEl: HTMLElement | null = null;
let toastTimer: number | null = null;

function isExtensionContextValid(): boolean {
  try {
    return Boolean(chrome?.runtime?.id);
  } catch {
    return false;
  }
}

async function safeSendMessage<T = unknown>(msg: unknown): Promise<T | null> {
  if (!isExtensionContextValid()) return null;
  try {
    return (await chrome.runtime.sendMessage(msg)) as T;
  } catch {
    return null;
  }
}

function readLocalHints(): typeof latestLocalHints {
  const now = Date.now();
  if (latestLocalHints.length > 0 && now - latestLocalHints[0].timestamp <= 5 * 60 * 1000) {
    return latestLocalHints;
  }
  try {
    const raw = window.sessionStorage.getItem(LOCAL_HINT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as typeof latestLocalHints;
    if (Array.isArray(parsed)) {
      return parsed.filter((h) => now - h.timestamp <= 5 * 60 * 1000);
    }
  } catch {
    // ignore sessionStorage restrictions
  }
  return [];
}

function sendLoginHints(
  identifiers: string[],
  source: 'input' | 'submit' | 'click-account' | 'url'
): void {
  const cleaned = Array.from(
    new Set(
      identifiers
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && !/^\d{6,8}$/.test(s))
    )
  );
  if (cleaned.length === 0) return;

  const signature = cleaned.map((s) => s.toLowerCase()).sort().join('|');
  const now = Date.now();
  if (signature === lastHintSignature && now - lastHintSentAt < 600 && source === 'input') {
    return;
  }
  lastHintSignature = signature;
  lastHintSentAt = now;

  latestLocalHints = cleaned.map((identifier) => ({
    identifier,
    timestamp: now,
    source,
  }));
  try {
    window.sessionStorage.setItem(LOCAL_HINT_STORAGE_KEY, JSON.stringify(latestLocalHints));
  } catch {
    // ignore sessionStorage errors
  }

  void safeSendMessage({
    type: 'RECORD_LOGIN_HINTS',
    payload: {
      hostname: location.hostname,
      identifiers: cleaned,
      source,
    },
  });
}

function captureLoginInputsFrom(container: ParentNode, source: 'input' | 'submit'): void {
  let found = extractLoginIdentifiersFromContainer(container, document);
  if (found.length === 0 && container !== document) {
    found = extractLoginIdentifiersFromContainer(document, document);
  }
  if (found.length > 0) {
    sendLoginHints(found, source);
  }
}

function ensureOverlayHost(): ShadowRoot {
  if (shadowHost && document.contains(shadowHost) && shadowRoot) {
    return shadowRoot;
  }
  shadowHost = document.createElement('div');
  shadowHost.id = 'vaultkey-2fa-shadow-host';
  shadowHost.style.cssText =
    'position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0; pointer-events: none;';
  shadowRoot = shadowHost.attachShadow({ mode: 'open' });
  (document.documentElement || document.body).appendChild(shadowHost);
  return shadowRoot;
}

function clearFloatingUi(): void {
  if (shadowRoot) {
    shadowRoot.innerHTML = '';
  }
  activeAnchorEl = null;
}

function getAnchorElement(target: OtpTarget): HTMLElement {
  return target.kind === 'single' ? target.element : target.elements[0];
}

function computeAnchorCoords(anchor: HTMLElement): { top: number; left: number; width: number } {
  const rect = anchor.getBoundingClientRect();
  const vpW = window.innerWidth;
  const vpH = window.innerHeight;
  const desiredWidth = Math.max(290, Math.min(350, rect.width || 320));

  let left = rect.left;
  if (left + desiredWidth > vpW - 12) {
    left = Math.max(12, vpW - desiredWidth - 12);
  }
  if (left < 12) left = 12;

  let top = rect.bottom + 8;
  if (top + 220 > vpH && rect.top > 240) {
    top = Math.max(12, rect.top - 8);
  }

  return { top, left, width: desiredWidth };
}

function baseFloatingStyles(): string {
  return `
    <style>
      * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
      .vk-card {
        position: fixed;
        pointer-events: auto;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(52, 211, 153, 0.35);
        border-radius: 12px;
        box-shadow: 0 18px 40px rgba(2, 6, 23, 0.55), 0 0 0 1px rgba(255,255,255,0.05);
        overflow: hidden;
        animation: vkFadeIn 0.16s ease-out;
      }
      @keyframes vkFadeIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .vk-pill {
        position: fixed;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px 7px 11px;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(16, 185, 129, 0.45);
        border-radius: 999px;
        font-size: 12px;
        box-shadow: 0 10px 26px rgba(2, 6, 23, 0.45);
        animation: vkFadeIn 0.16s ease-out;
        max-width: 92vw;
      }
      .vk-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
        flex-shrink: 0;
      }
      .vk-text {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 240px;
      }
      .vk-btn-sm {
        background: rgba(148, 163, 184, 0.16);
        color: #e2e8f0;
        border: none;
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .vk-btn-sm:hover { background: rgba(16, 185, 129, 0.25); color: #fff; }
      .vk-close {
        background: transparent;
        border: none;
        color: #94a3b8;
        cursor: pointer;
        font-size: 15px;
        line-height: 1;
        padding: 0 2px;
      }
      .vk-close:hover { color: #fff; }
      .vk-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: rgba(16, 185, 129, 0.1);
        border-bottom: 1px solid rgba(148, 163, 184, 0.15);
      }
      .vk-title {
        font-size: 12px;
        font-weight: 700;
        color: #34d399;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .vk-search-wrap {
        padding: 8px 10px 4px;
      }
      .vk-search {
        width: 100%;
        padding: 6px 10px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        background: #1e293b;
        color: #f8fafc;
        font-size: 12px;
        outline: none;
      }
      .vk-search:focus { border-color: #10b981; }
      .vk-list {
        max-height: 230px;
        overflow-y: auto;
        padding: 6px;
      }
      .vk-item {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 10px;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: inherit;
        text-align: left;
        cursor: pointer;
      }
      .vk-item:hover { background: rgba(16, 185, 129, 0.14); }
      .vk-item-info { min-width: 0; flex: 1; }
      .vk-issuer {
        font-size: 12.5px;
        font-weight: 600;
        color: #f8fafc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .vk-account {
        font-size: 11px;
        color: #94a3b8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .vk-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 14px;
        font-weight: 700;
        color: #34d399;
        letter-spacing: 0.04em;
        flex-shrink: 0;
      }
      .vk-toast {
        position: fixed;
        right: 18px;
        bottom: 18px;
        pointer-events: auto;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(16, 185, 129, 0.45);
        border-radius: 10px;
        padding: 10px 14px;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
        animation: vkFadeIn 0.16s ease-out;
      }
      .vk-toast.error { border-color: rgba(248, 113, 113, 0.55); color: #fecaca; }
    </style>
  `;
}

function showPageToast(message: string, kind: 'success' | 'error' | 'info' = 'success'): void {
  const root = ensureOverlayHost();
  const existing = root.querySelector('.vk-toast');
  if (existing) existing.remove();

  const wrap = document.createElement('div');
  if (!root.querySelector('style')) {
    root.innerHTML = baseFloatingStyles();
  }
  wrap.className = `vk-toast ${kind === 'error' ? 'error' : ''}`;
  wrap.textContent = message;
  root.appendChild(wrap);

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    wrap.remove();
  }, 3500);
}

function tryAutoSubmit(target: OtpTarget): void {
  const anchor = getAnchorElement(target);
  const form =
    anchor.closest('form') ||
    anchor.closest('[role="dialog"]') ||
    anchor.parentElement?.parentElement?.parentElement;
  if (!form) return;

  let submitBtn = form.querySelector<HTMLElement>(
    'button[type="submit"], input[type="submit"], button:not([type="button"])'
  );
  if (!submitBtn) {
    const buttons = form.querySelectorAll<HTMLElement>('button, [role="button"], input[type="button"]');
    const btnRe = /(?:verify|submit|confirm|continue|login|next|xác\s*nhận|xác\s*thực|tiếp\s*tục|đăng\s*nhập)/i;
    for (let i = 0; i < buttons.length; i++) {
      const txt = (buttons[i].textContent || (buttons[i] as HTMLInputElement).value || '').trim();
      if (btnRe.test(txt)) {
        submitBtn = buttons[i];
        break;
      }
    }
  }
  if (submitBtn && !(submitBtn as HTMLButtonElement).disabled) {
    window.setTimeout(() => {
      submitBtn.click();
    }, 180);
  }
}

function applyCandidateFill(
  target: OtpTarget,
  candidate: CandidateWithCode,
  response: PageMatchResponse,
  isManualSelection: boolean
): void {
  const ok = fillOtpTarget(target, candidate.code);
  if (!ok) return;

  const anchor = getAnchorElement(target) as HTMLInputElement;
  const stepKey = `${candidate.entry.type === 'totp' ? Math.floor(Date.now() / 1000 / (candidate.period || 30)) : candidate.entry.counter}`;
  filledState.set(anchor, { stepKey, entryId: candidate.entry.id });

  // Learn alias if user picked manually and there is a clear single hint/page identifier
  let learnAlias: string | undefined;
  if (isManualSelection) {
    const combinedIdents = Array.from(
      new Set([...response.match.hintIdentifiers, ...response.match.extractedIdentifiers])
    );
    if (combinedIdents.length === 1) {
      learnAlias = combinedIdents[0];
    }
  }

  void safeSendMessage({
    type: 'MARK_ENTRY_USED',
    payload: {
      entryId: candidate.entry.id,
      hostname: location.hostname,
      learnDomain: response.settings.autoLearnDomains,
      learnAlias,
      incrementHotp: candidate.entry.type === 'hotp',
    },
  });

  if (response.settings.autoSubmitAfterFill || candidate.entry.autoSubmit) {
    tryAutoSubmit(target);
  }

  showFilledPill(target, candidate, response);
}

function showFilledPill(
  target: OtpTarget,
  candidate: CandidateWithCode,
  response: PageMatchResponse
): void {
  const anchor = getAnchorElement(target);
  activeAnchorEl = anchor;
  const coords = computeAnchorCoords(anchor);
  const root = ensureOverlayHost();
  const hasAlternatives = response.candidatesWithCodes.length > 1;

  root.innerHTML = `
    ${baseFloatingStyles()}
    <div class="vk-pill" style="top:${coords.top}px; left:${coords.left}px;">
      <span class="vk-dot"></span>
      <span class="vk-text">
        Đã điền: <strong>${escapeHtml(candidate.entry.issuer)}</strong> (${escapeHtml(candidate.entry.account)})
      </span>
      ${hasAlternatives ? '<button class="vk-btn-sm" id="vk-switch-btn">Đổi</button>' : ''}
      <button class="vk-close" id="vk-close-btn" title="Đóng">×</button>
    </div>
  `;

  root.getElementById('vk-close-btn')?.addEventListener('click', () => clearFloatingUi());
  root.getElementById('vk-switch-btn')?.addEventListener('click', () => {
    showAccountPicker(target, response);
  });

  window.setTimeout(() => {
    if (activeAnchorEl === anchor && root.querySelector('.vk-pill')) {
      clearFloatingUi();
    }
  }, 5500);
}

function showLockedPill(target: OtpTarget): void {
  const anchor = getAnchorElement(target);
  const coords = computeAnchorCoords(anchor);
  const root = ensureOverlayHost();
  root.innerHTML = `
    ${baseFloatingStyles()}
    <div class="vk-pill" style="top:${coords.top}px; left:${coords.left}px; border-color: rgba(251, 191, 36, 0.5);">
      <span class="vk-dot" style="background:#f59e0b;"></span>
      <span class="vk-text">VaultKey 2FA đang khoá — bấm icon tiện ích để mở khoá</span>
      <button class="vk-close" id="vk-close-btn">×</button>
    </div>
  `;
  root.getElementById('vk-close-btn')?.addEventListener('click', () => clearFloatingUi());
}

function showAccountPicker(target: OtpTarget, response: PageMatchResponse): void {
  const anchor = getAnchorElement(target);
  activeAnchorEl = anchor;
  const coords = computeAnchorCoords(anchor);
  const root = ensureOverlayHost();
  const items = response.candidatesWithCodes;

  const renderList = (query = '') => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (c) =>
            c.entry.issuer.toLowerCase().includes(q) ||
            c.entry.account.toLowerCase().includes(q)
        )
      : items;

    const listEl = root.getElementById('vk-list');
    if (!listEl) return;

    listEl.innerHTML = filtered
      .map(
        (c) => `
        <button class="vk-item" data-entry-id="${escapeHtml(c.entry.id)}">
          <div class="vk-item-info">
            <div class="vk-issuer">${escapeHtml(c.entry.issuer)}</div>
            <div class="vk-account">${escapeHtml(c.entry.account)}</div>
          </div>
          <div class="vk-code">${escapeHtml(formatOtpCode(c.code))}</div>
        </button>
      `
      )
      .join('');

    listEl.querySelectorAll<HTMLButtonElement>('.vk-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entryId = btn.getAttribute('data-entry-id');
        const chosen = items.find((c) => c.entry.id === entryId);
        if (chosen) {
          applyCandidateFill(target, chosen, response, true);
        }
      });
    });
  };

  root.innerHTML = `
    ${baseFloatingStyles()}
    <div class="vk-card" style="top:${coords.top}px; left:${coords.left}px; width:${coords.width}px;">
      <div class="vk-header">
        <span class="vk-title">Chọn tài khoản 2FA (${items.length})</span>
        <button class="vk-close" id="vk-close-btn" title="Đóng">×</button>
      </div>
      ${
        items.length > 4
          ? '<div class="vk-search-wrap"><input class="vk-search" id="vk-search" placeholder="Tìm nhanh tài khoản..." /></div>'
          : ''
      }
      <div class="vk-list" id="vk-list"></div>
    </div>
  `;

  renderList('');
  root.getElementById('vk-close-btn')?.addEventListener('click', () => clearFloatingUi());
  const searchEl = root.getElementById('vk-search') as HTMLInputElement | null;
  searchEl?.addEventListener('input', () => renderList(searchEl.value));
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function scanAndHandleOtp(forceTrigger = false): Promise<void> {
  if (!isExtensionContextValid()) return;

  const targets = findOtpInputTargets(document);
  if (targets.length === 0) return;

  const primary = targets[0];
  const anchor = getAnchorElement(primary) as HTMLInputElement;

  const pageIdentifiers = extractPageIdentifiers(document);
  const pageText = extractPageVisibleText(document);
  const localHints = readLocalHints();
  const response = await safeSendMessage<PageMatchResponse>({
    type: 'MATCH_AND_GENERATE',
    payload: {
      url: location.href,
      hostname: location.hostname,
      pageTitle: document.title,
      pageIdentifiers,
      pageText,
      localHints,
      otpFieldsFound: targets.length,
    },
  });

  if (!response) return;
  if (response.locked) {
    showLockedPill(primary);
    return;
  }

  if (!response.settings.autoFillEnabled && !forceTrigger) return;
  if (response.candidatesWithCodes.length === 0) return;

  const invalidErrorVisible = hasInvalidOtpError(document);
  const best = response.candidatesWithCodes[0];
  const currentStepKey = `${best.entry.type === 'totp' ? Math.floor(Date.now() / 1000 / (best.period || 30)) : best.entry.counter}`;
  const prevFill = filledState.get(anchor);

  if (
    !forceTrigger &&
    prevFill &&
    prevFill.entryId === best.entry.id &&
    prevFill.stepKey === currentStepKey &&
    !isTargetEmpty(primary)
  ) {
    return;
  }

  if (
    response.match.decision === 'autofill' &&
    (!invalidErrorVisible || forceTrigger) &&
    (isTargetEmpty(primary) || forceTrigger)
  ) {
    applyCandidateFill(primary, best, response, false);
    return;
  }

  if (
    (response.match.decision === 'pick' || invalidErrorVisible) &&
    (response.settings.showFloatingPicker || forceTrigger)
  ) {
    showAccountPicker(primary, response);
  }
}

function scheduleScan(delay = 220): void {
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => {
    void scanAndHandleOtp(false);
  }, delay);
}

function setupListeners(): void {
  // Capture username/email as user types (50ms fast debounce), blurs, focuses password, or Chrome autofills
  document.addEventListener(
    'input',
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement) {
        if (inputHintTimer) clearTimeout(inputHintTimer);
        inputHintTimer = window.setTimeout(() => {
          const form = target.closest('form') || target.parentElement?.parentElement || document;
          captureLoginInputsFrom(form, 'input');
        }, 50);
      }
    },
    true
  );

  document.addEventListener(
    'change',
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement) {
        const form = target.closest('form') || target.parentElement?.parentElement || document;
        captureLoginInputsFrom(form, 'input');
      }
    },
    true
  );

  document.addEventListener(
    'focusout',
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement) {
        const form = target.closest('form') || target.parentElement?.parentElement || document;
        captureLoginInputsFrom(form, 'input');
      }
    },
    true
  );

  // Capture immediately when pointer presses down on a login button BEFORE click navigation starts
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest<HTMLElement>(
        'button, [role="button"], input[type="submit"], a[role="button"]'
      );
      if (btn) {
        const form = btn.closest('form') || btn.closest('[role="dialog"]') || document;
        captureLoginInputsFrom(form, 'submit');
      }
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        const form = target?.closest('form') || target?.closest('[role="dialog"]') || document;
        captureLoginInputsFrom(form, 'submit');
      }
    },
    true
  );

  window.addEventListener('pagehide', () => {
    captureLoginInputsFrom(document, 'submit');
  });

  // Capture on form submission
  document.addEventListener(
    'submit',
    (e) => {
      const form = e.target;
      if (form instanceof HTMLFormElement) {
        captureLoginInputsFrom(form, 'submit');
      } else {
        captureLoginInputsFrom(document, 'submit');
      }
    },
    true
  );

  // Capture on button clicks (SPA "Next" / "Login" / account chooser tile click)
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Account chooser tile (e.g. Google "Choose an account")
      const accountTile = target.closest<HTMLElement>(
        '[data-identifier], [data-email], [data-account], [data-username]'
      );
      if (accountTile) {
        const id =
          accountTile.getAttribute('data-identifier') ||
          accountTile.getAttribute('data-email') ||
          accountTile.getAttribute('data-account') ||
          accountTile.getAttribute('data-username');
        if (id) sendLoginHints([id], 'click-account');
      }

      const clickable = target.closest<HTMLElement>(
        'button, [role="button"], input[type="submit"], a[role="button"], [role="link"]'
      );
      if (clickable) {
        // Check if tile itself displays an email address
        const txt = (clickable.textContent || '').trim();
        const emailMatch = txt.match(EMAIL_TEXT_RE);
        if (emailMatch && txt.length < 180) {
          sendLoginHints([emailMatch[0]], 'click-account');
        }
        const form = clickable.closest('form') || clickable.closest('[role="dialog"]') || document;
        captureLoginInputsFrom(form, 'submit');
      }

      // Close floating picker if user clicks outside our shadow host and outside anchor
      if (
        shadowHost &&
        !shadowHost.contains(target) &&
        activeAnchorEl &&
        target !== activeAnchorEl &&
        !activeAnchorEl.contains(target)
      ) {
        // Keep pill/picker open when clicking OTP input itself
      }
    },
    true
  );

  document.addEventListener(
    'focusin',
    (e) => {
      if (e.target instanceof HTMLInputElement) {
        if ((e.target.getAttribute('type') || '').toLowerCase() === 'password') {
          const form = e.target.closest('form') || e.target.parentElement?.parentElement || document;
          captureLoginInputsFrom(form, 'input');
        }
        scheduleScan(80);
      }
    },
    true
  );

  window.addEventListener('popstate', () => scheduleScan(250));
  window.addEventListener('hashchange', () => scheduleScan(250));

  const observer = new MutationObserver((mutations) => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleScan(220);
      return;
    }
    for (const m of mutations) {
      if (m.type === 'childList' && m.addedNodes.length > 0) {
        for (let i = 0; i < m.addedNodes.length; i++) {
          const node = m.addedNodes[i];
          if (node === shadowHost) continue;
          if (node instanceof HTMLElement) {
            if (node.tagName === 'INPUT' || node.querySelector('input')) {
              scheduleScan(200);
              return;
            }
          }
        }
      }
    }
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  // Listen to explicit commands from Popup / Background
  if (isExtensionContextValid()) {
    chrome.runtime.onMessage.addListener((msg: TabMessage, _sender, sendResponse) => {
      if (msg.type === 'TRIGGER_AUTOFILL_NOW') {
        const targets = findOtpInputTargets(document);
        if (msg.payload?.code && targets.length > 0) {
          const ok = fillOtpTarget(targets[0], msg.payload.code);
          if (ok) {
            showPageToast('Đã điền mã 2FA vào ô xác thực');
          }
          sendResponse({ filled: ok });
          return false;
        }
        void scanAndHandleOtp(true).then(() => sendResponse({ filled: targets.length > 0 }));
        return true;
      }

      if (msg.type === 'SHOW_PAGE_TOAST') {
        showPageToast(msg.payload.message, msg.payload.kind || 'info');
        sendResponse({ ok: true });
        return false;
      }
      return false;
    });
  }
}

setupListeners();
scheduleScan(120);
// Passively capture Chrome saved-password autofill values on Step 1 login pages
window.setTimeout(() => captureLoginInputsFrom(document, 'input'), 400);
window.setTimeout(() => captureLoginInputsFrom(document, 'input'), 1500);
