import { mergeImportedEntries, parseAnyImportText } from '../core/backup';
import { verifyLockPassword } from '../core/crypto';
import { extractRegistrableDomain } from '../core/domain-map';
import { matchVaultEntries } from '../core/matcher';
import { generateOtp } from '../core/otp';
import type { ParsedOtpInput, VaultEntry } from '../core/types';
import type {
  CandidateWithCode,
  PageMatchResponse,
  RuntimeMessage,
  VaultStateResponse,
} from '../shared/messaging';
import {
  getDiagnosticsForTab,
  getLockMetadata,
  getLoginHintsForTab,
  getVaultEntries,
  getVaultSettings,
  isSessionUnlocked,
  recordLoginHint,
  replaceLoginHintsForTab,
  saveDiagnostics,
  setSessionUnlocked,
  setVaultEntries,
} from '../shared/storage';

const OFFSCREEN_URL = 'offscreen.html';
let creatingOffscreen: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existingContexts.length > 0) return;

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.DOM_SCRAPING],
      justification: 'Decode QR code images into 2FA otpauth URIs offline',
    })
    .finally(() => {
      creatingOffscreen = null;
    });

  await creatingOffscreen;
}

async function decodeQrViaOffscreen(dataUrl: string): Promise<string[]> {
  await ensureOffscreenDocument();
  const res = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_DECODE_QR',
    dataUrl,
  })) as { ok?: boolean; texts?: string[] } | undefined;
  return res?.texts || [];
}

async function fetchUrlAsDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const resp = await fetch(url);
  const blob = await resp.blob();
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const mime = blob.type || 'image/png';
  return `data:${mime};base64,${btoa(bin)}`;
}

async function saveParsedAccounts(
  incoming: ParsedOtpInput[]
): Promise<{ addedCount: number; updatedCount: number }> {
  const existing = await getVaultEntries();
  const { merged, addedCount, updatedCount } = mergeImportedEntries(existing, incoming);
  await setVaultEntries(merged);
  return { addedCount, updatedCount };
}

async function notifyTabToast(
  tabId: number,
  message: string,
  kind: 'success' | 'error' | 'info' = 'success'
): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'SHOW_PAGE_TOAST',
      payload: { message, kind },
    });
  } catch {
    // Tab might not accept content scripts (e.g. chrome://)
  }
}

const PENDING_SCAN_KEY = 'vaultkey_pending_scan_screenshot_v1';

async function openScannerTab(screenshotDataUrl?: string): Promise<void> {
  if (screenshotDataUrl) {
    await chrome.storage.session.set({ [PENDING_SCAN_KEY]: screenshotDataUrl });
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL('scanner.html') });
}

async function startScreenScan(tabId?: number, windowId?: number): Promise<{ ok: boolean; reason?: string }> {
  let targetTabId = tabId;
  let targetWindowId = windowId;
  let tabUrl = '';

  if (typeof targetTabId !== 'number') {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = active?.id;
    targetWindowId = active?.windowId;
    tabUrl = active?.url || '';
  } else {
    try {
      const tab = await chrome.tabs.get(targetTabId);
      tabUrl = tab?.url || '';
      if (typeof targetWindowId !== 'number') targetWindowId = tab?.windowId;
    } catch {
      // ignore
    }
  }

  if (typeof targetTabId !== 'number') {
    await openScannerTab();
    return { ok: true, reason: 'Opened dedicated scanner page' };
  }

  const isRestrictedUrl =
    !tabUrl ||
    /^(chrome|edge|about|devtools|chrome-extension|view-source):/i.test(tabUrl);

  let screenshotDataUrl = '';
  if (!isRestrictedUrl) {
    try {
      screenshotDataUrl = await chrome.tabs.captureVisibleTab(
        targetWindowId ?? chrome.windows.WINDOW_ID_CURRENT,
        { format: 'png' }
      );
    } catch {
      screenshotDataUrl = '';
    }
  }

  if (!screenshotDataUrl) {
    await openScannerTab();
    return { ok: true, reason: 'Opened dedicated scanner for restricted tab' };
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      func: (screenshotUrl: string) => {
        (window as unknown as { __VK_SCAN_SCREENSHOT__?: string }).__VK_SCAN_SCREENSHOT__ =
          screenshotUrl;
      },
      args: [screenshotDataUrl],
    });
    await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      files: ['scanner-overlay.js'],
    });
    const verifyResults = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      func: () => Boolean(document.getElementById('vaultkey-qr-scanner-host')),
    });
    const mounted = Boolean(verifyResults?.[0]?.result);
    if (mounted) {
      return { ok: true };
    }
    await openScannerTab(screenshotDataUrl);
    return { ok: true, reason: 'Opened dedicated scanner fallback' };
  } catch {
    // Page blocks script injection (e.g., Chrome Web Store or PDF): open dedicated scanner with screenshot preloaded!
    await openScannerTab(screenshotDataUrl);
    return { ok: true, reason: 'Opened dedicated scanner with captured screenshot' };
  }
}

async function handleMatchAndGenerate(
  tabId: number,
  tabUrl: string | undefined,
  payload: {
    url: string;
    hostname: string;
    pageTitle: string;
    pageIdentifiers: string[];
    pageText?: string;
    localHints?: Array<{
      identifier: string;
      timestamp: number;
      source: 'input' | 'submit' | 'click-account' | 'url';
    }>;
    otpFieldsFound: number;
  }
): Promise<PageMatchResponse> {
  const settings = await getVaultSettings();
  const unlocked = await isSessionUnlocked();

  if (!unlocked) {
    return {
      locked: true,
      settings,
      match: {
        decision: 'none',
        bestMatch: null,
        candidates: [],
        extractedIdentifiers: payload.pageIdentifiers,
        hintIdentifiers: [],
      },
      candidatesWithCodes: [],
    };
  }

  const entries = await getVaultEntries();
  const hints = await getLoginHintsForTab(tabId, payload.hostname);

  // If frame is on a different hostname from top tab (e.g. embedded SSO widget), merge hints from top tab too
  let mergedHints = [...hints];
  if (tabUrl) {
    try {
      const topHost = new URL(tabUrl).hostname;
      if (topHost && topHost !== payload.hostname) {
        const topHints = await getLoginHintsForTab(tabId, topHost);
        mergedHints = [...mergedHints, ...topHints];
      }
    } catch {
      // ignore invalid tab url
    }
  }

  if (Array.isArray(payload.localHints) && payload.localHints.length > 0) {
    const regDomain = extractRegistrableDomain(payload.hostname);
    for (const lh of payload.localHints) {
      mergedHints.push({
        tabId,
        domain: regDomain,
        hostname: payload.hostname.toLowerCase(),
        identifier: lh.identifier,
        source: lh.source,
        timestamp: lh.timestamp,
      });
    }
  }

  let match = matchVaultEntries({
    hostname: payload.hostname,
    url: payload.url,
    pageTitle: payload.pageTitle,
    pageIdentifiers: settings.autoDetectAccount ? payload.pageIdentifiers : [],
    pageText: settings.autoDetectAccount ? payload.pageText : '',
    tabId,
    loginHints: settings.autoDetectAccount ? mergedHints : [],
    entries,
  });

  // Fallback check against top tab hostname if inside an unrelated SSO iframe domain
  if (match.candidates.length === 0 && tabUrl) {
    try {
      const topHost = new URL(tabUrl).hostname;
      if (topHost && topHost !== payload.hostname) {
        match = matchVaultEntries({
          hostname: topHost,
          url: tabUrl,
          pageTitle: payload.pageTitle,
          pageIdentifiers: settings.autoDetectAccount ? payload.pageIdentifiers : [],
          pageText: settings.autoDetectAccount ? payload.pageText : '',
          tabId,
          loginHints: settings.autoDetectAccount ? mergedHints : [],
          entries,
        });
      }
    } catch {
      // ignore
    }
  }

  const candidatesWithCodes: CandidateWithCode[] = await Promise.all(
    match.candidates.slice(0, 20).map(async (c) => {
      const otp = await generateOtp(c.entry);
      return {
        entry: c.entry,
        code: otp.code,
        remainingSeconds: otp.remainingSeconds,
        period: otp.period,
        score: c.score,
        reasons: c.reasons,
      };
    })
  );

  await saveDiagnostics({
    tabId,
    url: payload.url,
    hostname: payload.hostname,
    domain: extractRegistrableDomain(payload.hostname),
    timestamp: Date.now(),
    otpFieldsFound: payload.otpFieldsFound,
    extractedIdentifiers: match.extractedIdentifiers,
    hintIdentifiers: match.hintIdentifiers,
    decision: match.decision,
    selectedEntryId: match.bestMatch?.entry.id,
    selectedLabel: match.bestMatch
      ? `${match.bestMatch.entry.issuer} (${match.bestMatch.entry.account})`
      : undefined,
    topCandidates: match.candidates.slice(0, 5).map((c) => ({
      id: c.entry.id,
      label: `${c.entry.issuer} (${c.entry.account})`,
      score: c.score,
      reasons: c.reasons,
    })),
    status:
      match.decision === 'autofill'
        ? 'Tự động điền'
        : match.decision === 'pick'
          ? 'Hiển thị chọn tài khoản'
          : 'Không khớp tài khoản nào',
  });

  return {
    locked: false,
    settings,
    match,
    candidatesWithCodes,
  };
}

async function handleMarkEntryUsed(payload: {
  entryId: string;
  hostname: string;
  learnDomain: boolean;
  learnAlias?: string;
  incrementHotp?: boolean;
}): Promise<void> {
  const entries = await getVaultEntries();
  const idx = entries.findIndex((e) => e.id === payload.entryId);
  if (idx === -1) return;

  const entry: VaultEntry = { ...entries[idx] };
  entry.useCount = (entry.useCount || 0) + 1;
  entry.lastUsedAt = Date.now();
  entry.updatedAt = Date.now();

  if (payload.incrementHotp && entry.type === 'hotp') {
    entry.counter = (entry.counter || 0) + 1;
  }

  if (payload.learnDomain && payload.hostname) {
    const reg = extractRegistrableDomain(payload.hostname);
    const domainSet = new Set(entry.domains.map((d) => d.toLowerCase()));
    if (reg) domainSet.add(reg);
    entry.domains = Array.from(domainSet);
  }

  if (payload.learnAlias) {
    const alias = payload.learnAlias.trim();
    const existingLower = new Set([
      entry.account.toLowerCase(),
      ...entry.loginAliases.map((a) => a.toLowerCase()),
    ]);
    if (alias && !existingLower.has(alias.toLowerCase())) {
      entry.loginAliases = [...entry.loginAliases, alias];
    }
  }

  entries[idx] = entry;
  await setVaultEntries(entries);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'vaultkey-scan-image-qr',
      title: 'Quét mã QR 2FA từ ảnh này (VaultKey)',
      contexts: ['image'],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'vaultkey-scan-image-qr' || !info.srcUrl) return;
  try {
    const dataUrl = await fetchUrlAsDataUrl(info.srcUrl);
    const texts = await decodeQrViaOffscreen(dataUrl);
    const parsed: ParsedOtpInput[] = [];
    for (const t of texts) {
      const res = await parseAnyImportText(t);
      parsed.push(...res.entries);
    }

    if (parsed.length > 0) {
      const { addedCount, updatedCount } = await saveParsedAccounts(parsed);
      if (tab?.id) {
        await notifyTabToast(
          tab.id,
          updatedCount > 0
            ? `✓ Đã lưu ${addedCount} mới, cập nhật ${updatedCount} tài khoản 2FA`
            : `✓ Đã thêm ${addedCount} tài khoản 2FA từ ảnh QR`,
          'success'
        );
      }
    } else if (tab?.id) {
      await notifyTabToast(
        tab.id,
        'Không tìm thấy mã QR 2FA hợp lệ trong ảnh này.',
        'error'
      );
    }
  } catch {
    if (tab?.id) {
      await notifyTabToast(
        tab.id,
        'Không thể đọc ảnh này trực tiếp — hãy dùng Quét QR trên màn hình.',
        'error'
      );
    }
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!active?.id) return;

  if (command === 'scan-qr') {
    await startScreenScan(active.id, active.windowId);
  } else if (command === 'autofill-now') {
    try {
      await chrome.tabs.sendMessage(active.id, { type: 'TRIGGER_AUTOFILL_NOW' });
    } catch {
      // ignore
    }
  }
});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'RECORD_LOGIN_HINTS': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number') {
          await replaceLoginHintsForTab(
            tabId,
            msg.payload.hostname,
            msg.payload.identifiers,
            msg.payload.source
          );
        }
        sendResponse({ ok: true });
        break;
      }

      case 'RECORD_LOGIN_HINT': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number') {
          await recordLoginHint(
            tabId,
            msg.payload.hostname,
            msg.payload.identifier,
            msg.payload.source
          );
        }
        sendResponse({ ok: true });
        break;
      }

      case 'MATCH_AND_GENERATE': {
        const tabId = sender.tab?.id ?? -1;
        const result = await handleMatchAndGenerate(tabId, sender.tab?.url, msg.payload);
        sendResponse(result);
        break;
      }

      case 'MARK_ENTRY_USED': {
        await handleMarkEntryUsed(msg.payload);
        sendResponse({ ok: true });
        break;
      }

      case 'GET_VAULT_STATE': {
        const [entries, settings, lockMeta, unlocked] = await Promise.all([
          getVaultEntries(),
          getVaultSettings(),
          getLockMetadata(),
          isSessionUnlocked(),
        ]);
        const state: VaultStateResponse = {
          entries: unlocked ? entries : [],
          settings,
          lockMeta,
          locked: !unlocked,
        };
        sendResponse(state);
        break;
      }

      case 'UNLOCK_VAULT': {
        const lockMeta = await getLockMetadata();
        if (!lockMeta?.enabled) {
          await setSessionUnlocked(true);
          sendResponse({ ok: true });
          break;
        }
        const ok = await verifyLockPassword(lockMeta, msg.payload.password);
        if (ok) {
          await setSessionUnlocked(true);
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: 'Mật khẩu không đúng' });
        }
        break;
      }

      case 'LOCK_VAULT': {
        await setSessionUnlocked(false);
        sendResponse({ ok: true });
        break;
      }

      case 'START_SCREEN_SCAN': {
        const res = await startScreenScan(msg.payload?.tabId, msg.payload?.windowId);
        sendResponse(res);
        break;
      }

      case 'SAVE_SCANNED_ACCOUNTS': {
        const res = await saveParsedAccounts(msg.payload.entries);
        sendResponse(res);
        break;
      }

      case 'FILL_ENTRY_ON_TAB': {
        try {
          await chrome.tabs.sendMessage(msg.payload.tabId, {
            type: 'TRIGGER_AUTOFILL_NOW',
            payload: { entryId: msg.payload.entryId, code: msg.payload.code },
          });
        } catch {
          // ignore if frame unreachable
        }
        const settings = await getVaultSettings();
        await handleMarkEntryUsed({
          entryId: msg.payload.entryId,
          hostname: msg.payload.hostname || '',
          learnDomain: settings.autoLearnDomains,
        });
        sendResponse({ ok: true });
        break;
      }

      case 'GET_DIAGNOSTICS': {
        const diag = await getDiagnosticsForTab(msg.payload?.tabId);
        sendResponse(diag);
        break;
      }

      case 'DECODE_QR_DATA_URL': {
        const texts = await decodeQrViaOffscreen(msg.payload.dataUrl);
        sendResponse({ texts });
        break;
      }

      case 'TOAST_NOTIFY': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number') {
          await notifyTabToast(tabId, msg.payload.message, msg.payload.kind);
        }
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false });
    }
  })().catch((err) => {
    console.error('VaultKey background error:', err);
    sendResponse({ ok: false, error: String(err) });
  });

  return true;
});
