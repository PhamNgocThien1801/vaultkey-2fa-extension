import {
  Check,
  ExternalLink,
  ImagePlus,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Send,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeImportedEntries } from '../core/backup';
import { extractRegistrableDomain } from '../core/domain-map';
import { matchVaultEntries } from '../core/matcher';
import { formatOtpCode, generateOtp, type GeneratedOtp } from '../core/otp';
import { DEFAULT_SETTINGS, type ParsedOtpInput, type VaultEntry, type VaultSettings } from '../core/types';
import type { VaultStateResponse } from '../shared/messaging';
import { getVaultEntries, setVaultEntries, setVaultSettings } from '../shared/storage';
import { AddAccountModal } from '../ui/components/AddAccountModal';
import { CountdownRing } from '../ui/components/CountdownRing';
import { EntryEditModal } from '../ui/components/EntryEditModal';
import { QrExportModal } from '../ui/components/QrExportModal';
import { getIssuerColor, t } from '../ui/i18n';

export const PopupApp: React.FC = () => {
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [settings, setSettings] = useState<VaultSettings>(DEFAULT_SETTINGS);
  const [locked, setLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');

  const [codes, setCodes] = useState<Record<string, GeneratedOtp>>({});
  const [search, setSearch] = useState('');
  const [activeTabInfo, setActiveTabInfo] = useState<{
    id: number;
    windowId: number;
    url: string;
    hostname: string;
    title: string;
  } | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [filledId, setFilledId] = useState<string | null>(null);
  const [addModalTab, setAddModalTab] = useState<'image' | 'text' | 'manual' | null>(null);
  const [qrModalEntry, setQrModalEntry] = useState<VaultEntry | null>(null);
  const [editModalEntry, setEditModalEntry] = useState<VaultEntry | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  const applyTheme = useCallback((mode: VaultSettings['theme']) => {
    const resolved =
      mode === 'system'
        ? window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark'
        : mode;
    document.documentElement.setAttribute('data-theme', resolved);
  }, []);

  const refreshState = useCallback(async () => {
    const state = (await chrome.runtime.sendMessage({
      type: 'GET_VAULT_STATE',
    })) as VaultStateResponse;
    setSettings(state.settings);
    setLocked(state.locked);
    setEntries(state.entries);
    applyTheme(state.settings.theme);
  }, [applyTheme]);

  useEffect(() => {
    void refreshState();
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id) {
        let hostname = '';
        if (tab.url && /^https?:/i.test(tab.url)) {
          try {
            hostname = new URL(tab.url).hostname.toLowerCase();
          } catch {
            hostname = '';
          }
        }
        setActiveTabInfo({
          id: tab.id,
          windowId: tab.windowId,
          url: tab.url || '',
          hostname,
          title: tab.title || '',
        });
      }
    });
  }, [refreshState]);

  // Live 1s TOTP tick
  useEffect(() => {
    if (locked || entries.length === 0) return;

    let cancelled = false;
    const updateAllCodes = async () => {
      const now = Date.now();
      const map: Record<string, GeneratedOtp> = {};
      await Promise.all(
        entries.map(async (entry) => {
          try {
            map[entry.id] = await generateOtp(entry, now);
          } catch {
            // ignore malformed
          }
        })
      );
      if (!cancelled) setCodes(map);
    };

    void updateAllCodes();
    const timer = window.setInterval(() => {
      void updateAllCodes();
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [entries, locked]);

  useEffect(() => {
    searchRef.current?.focus();
  }, [locked]);

  const lang = settings.language || 'vi';

  const tabMatchedIds = useMemo(() => {
    if (!activeTabInfo?.hostname || entries.length === 0) return new Set<string>();
    const res = matchVaultEntries({
      hostname: activeTabInfo.hostname,
      url: activeTabInfo.url,
      pageTitle: activeTabInfo.title,
      entries,
    });
    return new Set(res.candidates.map((c) => c.entry.id));
  }, [activeTabInfo, entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? entries.filter(
          (e) =>
            e.issuer.toLowerCase().includes(q) ||
            e.account.toLowerCase().includes(q) ||
            e.domains.some((d) => d.toLowerCase().includes(q)) ||
            e.loginAliases.some((a) => a.toLowerCase().includes(q)) ||
            e.tags.some((tg) => tg.toLowerCase().includes(q))
        )
      : entries;

    return [...list].sort((a, b) => {
      if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
      const aMatch = tabMatchedIds.has(a.id) ? 1 : 0;
      const bMatch = tabMatchedIds.has(b.id) ? 1 : 0;
      if (bMatch !== aMatch) return bMatch - aMatch;
      return a.issuer.localeCompare(b.issuer);
    });
  }, [entries, search, tabMatchedIds]);

  const matchedEntries = useMemo(
    () => filteredEntries.filter((e) => tabMatchedIds.has(e.id)),
    [filteredEntries, tabMatchedIds]
  );

  const otherEntries = useMemo(
    () => filteredEntries.filter((e) => !tabMatchedIds.has(e.id)),
    [filteredEntries, tabMatchedIds]
  );

  const handleScanScreen = async () => {
    try {
      await chrome.runtime.sendMessage({
        type: 'START_SCREEN_SCAN',
        payload: activeTabInfo
          ? { tabId: activeTabInfo.id, windowId: activeTabInfo.windowId }
          : undefined,
      });
    } catch {
      await chrome.tabs.create({ url: chrome.runtime.getURL('scanner.html') });
    }
    window.close();
  };

  const openVaultPage = (tab?: string) => {
    const url = chrome.runtime.getURL(tab ? `vault.html?tab=${tab}` : 'vault.html');
    void chrome.tabs.create({ url });
    window.close();
  };

  const handleCopyCode = async (entry: VaultEntry) => {
    const otp = codes[entry.id];
    if (!otp) return;
    await navigator.clipboard.writeText(otp.code);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId((prev) => (prev === entry.id ? null : prev)), 1600);
  };

  const handleFillOnTab = async (entry: VaultEntry) => {
    const otp = codes[entry.id];
    if (!otp || !activeTabInfo) return;
    await chrome.runtime.sendMessage({
      type: 'FILL_ENTRY_ON_TAB',
      payload: {
        tabId: activeTabInfo.id,
        entryId: entry.id,
        code: otp.code,
        hostname: activeTabInfo.hostname,
      },
    });
    setFilledId(entry.id);
    setTimeout(() => setFilledId((prev) => (prev === entry.id ? null : prev)), 1800);
    await refreshState();
  };

  const handleAddEntries = async (incoming: ParsedOtpInput[]) => {
    const current = await getVaultEntries();
    const { merged, addedCount, updatedCount } = mergeImportedEntries(current, incoming);
    await setVaultEntries(merged);
    await refreshState();
    return { addedCount, updatedCount };
  };

  const handleSaveEdit = async (updated: VaultEntry) => {
    const current = await getVaultEntries();
    const next = current.map((e) => (e.id === updated.id ? updated : e));
    await setVaultEntries(next);
    await refreshState();
  };

  const handleTogglePin = async (entry: VaultEntry) => {
    const current = await getVaultEntries();
    const next = current.map((e) =>
      e.id === entry.id ? { ...e, pinned: !e.pinned, updatedAt: Date.now() } : e
    );
    await setVaultEntries(next);
    await refreshState();
  };

  const handleDelete = async (entry: VaultEntry) => {
    if (!window.confirm(`${t(lang, 'confirmDelete')} (${entry.issuer} — ${entry.account})`)) {
      return;
    }
    const current = await getVaultEntries();
    await setVaultEntries(current.filter((e) => e.id !== entry.id));
    await refreshState();
  };

  const handleIncrementHotp = async (entry: VaultEntry) => {
    const current = await getVaultEntries();
    const next = current.map((e) =>
      e.id === entry.id ? { ...e, counter: (e.counter || 0) + 1, updatedAt: Date.now() } : e
    );
    await setVaultEntries(next);
    await refreshState();
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    const res = (await chrome.runtime.sendMessage({
      type: 'UNLOCK_VAULT',
      payload: { password: unlockPassword },
    })) as { ok: boolean; error?: string };
    if (res.ok) {
      setUnlockPassword('');
      await refreshState();
    } else {
      setUnlockError(res.error || t(lang, 'wrongPassword'));
    }
  };

  const handleToggleAutoFill = async () => {
    const next = await setVaultSettings({ autoFillEnabled: !settings.autoFillEnabled });
    setSettings(next);
  };

  const handleToggleAutoSubmit = async () => {
    const next = await setVaultSettings({ autoSubmitAfterFill: !settings.autoSubmitAfterFill });
    setSettings(next);
  };

  const renderEntryCard = (entry: VaultEntry, isMatchSection: boolean) => {
    const otp = codes[entry.id];
    const color = getIssuerColor(entry.issuer);
    const monogram = (entry.issuer || 'A').slice(0, 2).toUpperCase();
    const isCopied = copiedId === entry.id;
    const isFilled = filledId === entry.id;

    return (
      <div
        key={`${isMatchSection ? 'm-' : ''}${entry.id}`}
        style={{
          background: isMatchSection ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-secondary)',
          border: `1px solid ${isMatchSection ? 'rgba(16, 185, 129, 0.35)' : 'var(--border)'}`,
          borderRadius: 12,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: `${color}22`,
              color,
              border: `1px solid ${color}44`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 12,
              flexShrink: 0,
            }}
          >
            {monogram}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  fontWeight: 700,
                  fontSize: 13.5,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {entry.issuer}
              </span>
              {entry.pinned && <Star size={11} fill="#f59e0b" color="#f59e0b" />}
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={entry.account}
            >
              {entry.account}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              onClick={() => handleCopyCode(entry)}
              title={t(lang, 'copyCode')}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '2px 4px',
                cursor: 'pointer',
                textAlign: 'right',
              }}
            >
              <div
                className="mono"
                style={{
                  fontSize: 19,
                  fontWeight: 800,
                  letterSpacing: '0.04em',
                  color: isCopied ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                {otp ? formatOtpCode(otp.code) : '••• •••'}
              </div>
              {isCopied && (
                <div style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 700 }}>
                  {t(lang, 'copied')}
                </div>
              )}
            </button>

            {entry.type === 'hotp' ? (
              <button
                className="btn-icon"
                onClick={() => handleIncrementHotp(entry)}
                title="Tạo mã HOTP tiếp theo"
              >
                <RefreshCw size={15} />
              </button>
            ) : (
              <CountdownRing
                remaining={otp?.remainingSeconds ?? 30}
                period={otp?.period ?? 30}
                size={28}
              />
            )}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid var(--border)',
            paddingTop: 5,
            marginTop: 2,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, overflow: 'hidden' }}>
            {entry.domains[0] && (
              <span className="pill" style={{ fontSize: 10, padding: '1px 6px' }}>
                {entry.domains[0]}
              </span>
            )}
            {entry.loginAliases[0] && (
              <span className="pill" style={{ fontSize: 10, padding: '1px 6px' }}>
                +{entry.loginAliases.length} alias
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {activeTabInfo && (
              <button
                className="btn"
                style={{
                  padding: '3px 8px',
                  fontSize: 11,
                  background: isFilled ? 'var(--accent)' : 'var(--accent-soft)',
                  color: isFilled ? '#022c22' : 'var(--accent)',
                }}
                onClick={() => handleFillOnTab(entry)}
                title="Điền mã này vào trang đang mở"
              >
                {isFilled ? <Check size={12} /> : <Send size={11} />}
                {isFilled ? 'Đã điền' : t(lang, 'fillNow')}
              </button>
            )}
            <button
              className="btn-icon"
              onClick={() => setQrModalEntry(entry)}
              title={t(lang, 'exportQr')}
            >
              <QrCode size={13} />
            </button>
            <button
              className="btn-icon"
              onClick={() => setEditModalEntry(entry)}
              title={t(lang, 'edit')}
            >
              <Pencil size={13} />
            </button>
            <button
              className="btn-icon"
              onClick={() => handleTogglePin(entry)}
              title={entry.pinned ? t(lang, 'unpin') : t(lang, 'pin')}
            >
              <Star size={13} color={entry.pinned ? '#f59e0b' : 'currentColor'} />
            </button>
            <button
              className="btn-icon"
              onClick={() => handleDelete(entry)}
              title={t(lang, 'delete')}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (locked) {
    return (
      <div style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 12 }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            background: 'var(--accent-soft)',
            color: 'var(--accent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: 28,
          }}
        >
          <Lock size={26} />
        </div>
        <h2 style={{ margin: 0, fontSize: 17 }}>{t(lang, 'lockedTitle')}</h2>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
          {t(lang, 'lockedDesc')}
        </p>
        <form onSubmit={handleUnlock} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
          <input
            type="password"
            className="input"
            placeholder="Nhập mật khẩu..."
            value={unlockPassword}
            onChange={(e) => setUnlockPassword(e.target.value)}
            autoFocus
          />
          {unlockError && (
            <div style={{ fontSize: 12, color: '#f87171' }}>{unlockError}</div>
          )}
          <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: 10 }}>
            {t(lang, 'unlockBtn')}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '580px' }}>
      {/* Header */}
      <div
        style={{
          padding: '12px 14px 10px',
          background: 'var(--bg-secondary)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ShieldCheck size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 14, lineHeight: 1.1 }}>{t(lang, 'appName')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {entries.length} tài khoản
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="btn btn-primary"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={handleScanScreen}
              title="Quét mã QR trên màn hình (Alt+Shift+Q)"
            >
              <ScanLine size={14} /> Quét QR
            </button>
            <button
              className="btn btn-outline"
              style={{ padding: '6px 9px', fontSize: 12 }}
              onClick={() => setAddModalTab('image')}
              title="Thêm / Nhập ảnh QR hoặc chuỗi khoá"
            >
              <Plus size={14} />
            </button>
            <button
              className="btn btn-outline"
              style={{ padding: '6px 9px', fontSize: 12 }}
              onClick={() => openVaultPage()}
              title={t(lang, 'openDashboard')}
            >
              <ExternalLink size={14} />
            </button>
          </div>
        </div>

        {/* Search */}
        <div style={{ position: 'relative' }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
          />
          <input
            ref={searchRef}
            className="input"
            style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
            placeholder={t(lang, 'searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Main List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {entries.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '32px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <QrCode size={40} style={{ color: 'var(--accent)', opacity: 0.85 }} />
            <div style={{ fontWeight: 700, fontSize: 15 }}>{t(lang, 'emptyTitle')}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 300 }}>
              {t(lang, 'emptyDesc')}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', width: '100%', gap: 8, marginTop: 8 }}>
              <button className="btn btn-primary" onClick={handleScanScreen}>
                <ScanLine size={15} /> {t(lang, 'scanScreen')}
              </button>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button className="btn btn-outline" onClick={() => setAddModalTab('image')}>
                  <ImagePlus size={14} /> {t(lang, 'importImage')}
                </button>
                <button className="btn btn-outline" onClick={() => setAddModalTab('text')}>
                  <KeyRound size={14} /> {t(lang, 'importKey')}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {matchedEntries.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>{t(lang, 'currentTabMatches')}</span>
                  <span>{activeTabInfo?.hostname}</span>
                </div>
                {matchedEntries.map((entry) => renderEntryCard(entry, true))}
              </div>
            )}

            {otherEntries.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: matchedEntries.length > 0 ? 6 : 0 }}>
                {matchedEntries.length > 0 && (
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {t(lang, 'allAccounts')} ({otherEntries.length})
                  </div>
                )}
                {otherEntries.map((entry) => renderEntryCard(entry, false))}
              </div>
            )}

            {filteredEntries.length === 0 && (
              <div style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)', fontSize: 13 }}>
                Không tìm thấy tài khoản nào khớp "{search}"
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '8px 12px',
          background: 'var(--bg-secondary)',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="btn"
            style={{
              padding: '4px 8px',
              fontSize: 11,
              background: settings.autoFillEnabled ? 'var(--accent-soft)' : 'var(--bg-hover)',
              color: settings.autoFillEnabled ? 'var(--accent)' : 'var(--text-secondary)',
            }}
            onClick={handleToggleAutoFill}
          >
            {settings.autoFillEnabled ? t(lang, 'autoFillOn') : t(lang, 'autoFillOff')}
          </button>

          <button
            className="btn"
            style={{
              padding: '4px 8px',
              fontSize: 11,
              background: settings.autoSubmitAfterFill ? 'var(--accent-soft)' : 'var(--bg-hover)',
              color: settings.autoSubmitAfterFill ? 'var(--accent)' : 'var(--text-secondary)',
            }}
            onClick={handleToggleAutoSubmit}
            title="Tự động bấm nút Xác nhận/Đăng nhập ngay sau khi điền mã 2FA"
          >
            {settings.autoSubmitAfterFill ? 'Tự bấm gửi: Bật' : 'Tự bấm gửi: Tắt'}
          </button>
        </div>

        <button
          className="btn btn-outline"
          style={{ padding: '4px 9px', fontSize: 11 }}
          onClick={() => openVaultPage('export')}
        >
          <QrCode size={13} /> Xuất QR
        </button>
      </div>

      {addModalTab && (
        <AddAccountModal
          initialTab={addModalTab}
          defaultDomain={activeTabInfo?.hostname ? extractRegistrableDomain(activeTabInfo.hostname) : ''}
          onClose={() => setAddModalTab(null)}
          onAddEntries={handleAddEntries}
        />
      )}

      {qrModalEntry && (
        <QrExportModal entry={qrModalEntry} onClose={() => setQrModalEntry(null)} />
      )}

      {editModalEntry && (
        <EntryEditModal
          entry={editModalEntry}
          onClose={() => setEditModalEntry(null)}
          onSave={handleSaveEdit}
        />
      )}
    </div>
  );
};
