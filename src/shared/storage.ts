import { extractRegistrableDomain } from '../core/domain-map';
import {
  DEFAULT_SETTINGS,
  type AutofillDiagnostics,
  type LockMetadata,
  type LoginHintRecord,
  type VaultEntry,
  type VaultSettings,
} from '../core/types';

const STORAGE_KEYS = {
  ENTRIES: 'vaultkey_entries_v1',
  SETTINGS: 'vaultkey_settings_v1',
  LOCK_META: 'vaultkey_lock_meta_v1',
  HINTS: 'vaultkey_session_hints_v1',
  UNLOCKED: 'vaultkey_session_unlocked_v1',
  DIAGNOSTICS: 'vaultkey_session_diagnostics_v1',
} as const;

export async function getVaultEntries(): Promise<VaultEntry[]> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.ENTRIES);
  const raw = res[STORAGE_KEYS.ENTRIES];
  return Array.isArray(raw) ? (raw as VaultEntry[]) : [];
}

export async function setVaultEntries(entries: VaultEntry[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.ENTRIES]: entries });
}

export async function getVaultSettings(): Promise<VaultSettings> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const raw = res[STORAGE_KEYS.SETTINGS];
  return { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
}

export async function setVaultSettings(
  partial: Partial<VaultSettings>
): Promise<VaultSettings> {
  const current = await getVaultSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getLockMetadata(): Promise<LockMetadata | null> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.LOCK_META);
  const raw = res[STORAGE_KEYS.LOCK_META];
  return raw && typeof raw === 'object' ? (raw as LockMetadata) : null;
}

export async function setLockMetadata(meta: LockMetadata | null): Promise<void> {
  if (!meta) {
    await chrome.storage.local.remove(STORAGE_KEYS.LOCK_META);
  } else {
    await chrome.storage.local.set({ [STORAGE_KEYS.LOCK_META]: meta });
  }
}

export async function isSessionUnlocked(): Promise<boolean> {
  const settings = await getVaultSettings();
  if (!settings.lockEnabled) return true;
  const meta = await getLockMetadata();
  if (!meta?.enabled) return true;
  const res = await chrome.storage.session.get(STORAGE_KEYS.UNLOCKED);
  return res[STORAGE_KEYS.UNLOCKED] === true;
}

export async function setSessionUnlocked(unlocked: boolean): Promise<void> {
  await chrome.storage.session.set({ [STORAGE_KEYS.UNLOCKED]: unlocked });
}

export async function replaceLoginHintsForTab(
  tabId: number,
  hostname: string,
  identifiers: string[],
  source: LoginHintRecord['source']
): Promise<void> {
  const cleaned = Array.from(
    new Set(
      identifiers
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && !/^\d{6,8}$/.test(s))
    )
  );
  if (cleaned.length === 0) return;

  const res = await chrome.storage.session.get(STORAGE_KEYS.HINTS);
  const all: LoginHintRecord[] = Array.isArray(res[STORAGE_KEYS.HINTS])
    ? (res[STORAGE_KEYS.HINTS] as LoginHintRecord[])
    : [];

  const now = Date.now();
  const domain = extractRegistrableDomain(hostname);
  const normHost = hostname.toLowerCase();

  // Remove stale hints AND previous hints for this tab + domain so Account 2 cleanly supersedes Account 1
  const preserved = all.filter(
    (h) =>
      now - h.timestamp <= 20 * 60 * 1000 &&
      !(h.tabId === tabId && (h.domain === domain || h.hostname === normHost))
  );

  const newBatch: LoginHintRecord[] = cleaned.map((identifier) => ({
    tabId,
    domain,
    hostname: normHost,
    identifier,
    source,
    timestamp: now,
  }));

  await chrome.storage.session.set({
    [STORAGE_KEYS.HINTS]: [...newBatch, ...preserved].slice(0, 60),
  });
}

export async function recordLoginHint(
  tabId: number,
  hostname: string,
  identifier: string,
  source: LoginHintRecord['source']
): Promise<void> {
  await replaceLoginHintsForTab(tabId, hostname, [identifier], source);
}

export async function getLoginHintsForTab(
  tabId: number,
  hostname: string
): Promise<LoginHintRecord[]> {
  const res = await chrome.storage.session.get(STORAGE_KEYS.HINTS);
  const all: LoginHintRecord[] = Array.isArray(res[STORAGE_KEYS.HINTS])
    ? (res[STORAGE_KEYS.HINTS] as LoginHintRecord[])
    : [];
  const now = Date.now();
  const domain = extractRegistrableDomain(hostname);

  // Prioritize same-tab hints (same domain within 20m, OR any cross-domain SSO redirect within 5m)
  const sameTab = all.filter(
    (h) =>
      h.tabId === tabId &&
      ((now - h.timestamp <= 20 * 60 * 1000 &&
        (h.domain === domain || h.hostname === hostname.toLowerCase())) ||
        now - h.timestamp <= 5 * 60 * 1000)
  );
  if (sameTab.length > 0) return sameTab;

  return all.filter(
    (h) =>
      now - h.timestamp <= 10 * 60 * 1000 &&
      (h.domain === domain || h.hostname === hostname.toLowerCase())
  );
}

export async function saveDiagnostics(diag: AutofillDiagnostics): Promise<void> {
  const res = await chrome.storage.session.get(STORAGE_KEYS.DIAGNOSTICS);
  const map = (res[STORAGE_KEYS.DIAGNOSTICS] || {}) as Record<string, AutofillDiagnostics>;
  map[String(diag.tabId)] = diag;
  await chrome.storage.session.set({ [STORAGE_KEYS.DIAGNOSTICS]: map });
}

export async function getDiagnosticsForTab(
  tabId?: number
): Promise<AutofillDiagnostics | Record<string, AutofillDiagnostics> | null> {
  const res = await chrome.storage.session.get(STORAGE_KEYS.DIAGNOSTICS);
  const map = (res[STORAGE_KEYS.DIAGNOSTICS] || {}) as Record<string, AutofillDiagnostics>;
  if (typeof tabId === 'number') {
    return map[String(tabId)] || null;
  }
  return map;
}
