import {
  Activity,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  ImageDown,
  ImagePlus,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  exportEncryptedBackupJson,
  exportJsonBackup,
  exportOtpAuthText,
  mergeImportedEntries,
  parseAnyImportText,
} from '../core/backup';
import { createLockMetadata } from '../core/crypto';
import { encodeGoogleMigrationChunks } from '../core/migration';
import { buildOtpAuthUri, formatOtpCode, generateOtp, type GeneratedOtp } from '../core/otp';
import { decodeQrFromBlob, generateQrDataUrl, generateQrSheetPngDataUrl } from '../core/qr';
import {
  DEFAULT_SETTINGS,
  type AutofillDiagnostics,
  type ParsedOtpInput,
  type VaultEntry,
  type VaultSettings,
} from '../core/types';
import type { VaultStateResponse } from '../shared/messaging';
import {
  getVaultEntries,
  setLockMetadata,
  setSessionUnlocked,
  setVaultEntries,
  setVaultSettings,
} from '../shared/storage';
import { AddAccountModal } from '../ui/components/AddAccountModal';
import { CountdownRing } from '../ui/components/CountdownRing';
import { EntryEditModal } from '../ui/components/EntryEditModal';
import { QrExportModal } from '../ui/components/QrExportModal';
import { getIssuerColor } from '../ui/i18n';

type NavTab = 'accounts' | 'import' | 'export' | 'autofill' | 'settings';

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadDataUrl(filename: string, dataUrl: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

export const VaultApp: React.FC = () => {
  const initialTabParam = new URLSearchParams(window.location.search).get('tab') as NavTab | null;
  const [navTab, setNavTab] = useState<NavTab>(
    initialTabParam && ['accounts', 'import', 'export', 'autofill', 'settings'].includes(initialTabParam)
      ? initialTabParam
      : 'accounts'
  );

  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [settings, setSettings] = useState<VaultSettings>(DEFAULT_SETTINGS);
  const [locked, setLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');

  const [codes, setCodes] = useState<Record<string, GeneratedOtp>>({});
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showAddModal, setShowAddModal] = useState<'image' | 'text' | 'manual' | null>(null);
  const [qrModalEntry, setQrModalEntry] = useState<VaultEntry | null>(null);
  const [editModalEntry, setEditModalEntry] = useState<VaultEntry | null>(null);

  // Import workspace state
  const [importText, setImportText] = useState('');
  const [importBackupPwd, setImportBackupPwd] = useState('');
  const [importNeedsPwd, setImportNeedsPwd] = useState(false);
  const [importBanner, setImportBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Export workspace state
  const [exportScope, setExportScope] = useState<'all' | 'selected'>('all');
  const [exportPwd, setExportPwd] = useState('');
  const [migrationQrUrls, setMigrationQrUrls] = useState<string[]>([]);
  const [sheetPreviewUrl, setSheetPreviewUrl] = useState<string>('');
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // Diagnostics state
  const [diagnostics, setDiagnostics] = useState<AutofillDiagnostics[]>([]);

  // Master Lock setup state
  const [newLockPwd, setNewLockPwd] = useState('');
  const [lockMsg, setLockMsg] = useState<string | null>(null);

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

  const refreshDiagnostics = useCallback(async () => {
    const map = (await chrome.runtime.sendMessage({
      type: 'GET_DIAGNOSTICS',
    })) as Record<string, AutofillDiagnostics> | null;
    if (map && typeof map === 'object') {
      const list = Object.values(map).sort((a, b) => b.timestamp - a.timestamp);
      setDiagnostics(list);
    }
  }, []);

  useEffect(() => {
    void refreshState();
    void refreshDiagnostics();
  }, [refreshState, refreshDiagnostics]);

  useEffect(() => {
    if (locked || entries.length === 0) return;
    let cancelled = false;
    const tick = async () => {
      const now = Date.now();
      const map: Record<string, GeneratedOtp> = {};
      await Promise.all(
        entries.map(async (e) => {
          try {
            map[e.id] = await generateOtp(e, now);
          } catch {
            // ignore
          }
        })
      );
      if (!cancelled) setCodes(map);
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [entries, locked]);

  // Global clipboard paste image on Import tab
  useEffect(() => {
    if (navTab !== 'import' || locked) return;
    const onPaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imgs: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) imgs.push(f);
        }
      }
      if (imgs.length === 0) return;
      e.preventDefault();
      await handleImportQrFiles(imgs);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? entries.filter(
          (e) =>
            e.issuer.toLowerCase().includes(q) ||
            e.account.toLowerCase().includes(q) ||
            e.domains.some((d) => d.toLowerCase().includes(q)) ||
            e.loginAliases.some((a) => a.toLowerCase().includes(q)) ||
            e.tags.some((t) => t.toLowerCase().includes(q))
        )
      : entries;

    return [...list].sort((a, b) => {
      if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
      return a.issuer.localeCompare(b.issuer);
    });
  }, [entries, search]);

  const exportTargetEntries = useMemo(() => {
    if (exportScope === 'selected' && selectedIds.size > 0) {
      return entries.filter((e) => selectedIds.has(e.id));
    }
    return entries;
  }, [entries, exportScope, selectedIds]);

  const handleAddEntries = async (incoming: ParsedOtpInput[]) => {
    const current = await getVaultEntries();
    const { merged, addedCount, updatedCount } = mergeImportedEntries(current, incoming);
    await setVaultEntries(merged);
    await refreshState();
    return { addedCount, updatedCount };
  };

  const handleImportQrFiles = async (files: FileList | File[]) => {
    setImportBanner(null);
    const parsedAll: ParsedOtpInput[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      try {
        const texts = await decodeQrFromBlob(file);
        if (texts.length === 0) {
          errors.push(`Không tìm thấy mã QR trong "${file.name || 'clipboard'}"`);
          continue;
        }
        for (const text of texts) {
          const res = await parseAnyImportText(text);
          parsedAll.push(...res.entries);
          errors.push(...res.errors);
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    if (parsedAll.length > 0) {
      const { addedCount, updatedCount } = await handleAddEntries(parsedAll);
      setImportBanner({
        kind: 'ok',
        msg: `Đã nhập thành công ${addedCount} mới, cập nhật ${updatedCount} tài khoản từ ảnh QR.`,
      });
    } else {
      setImportBanner({
        kind: 'err',
        msg: errors[0] || 'Không đọc được mã QR 2FA hợp lệ.',
      });
    }
  };

  const handleImportTextSubmit = async () => {
    setImportBanner(null);
    const res = await parseAnyImportText(
      importText,
      importNeedsPwd ? importBackupPwd : undefined
    );
    if (res.needsPassword) {
      setImportNeedsPwd(true);
      setImportBanner({
        kind: 'err',
        msg: 'Bản sao lưu được mã hoá — hãy nhập mật khẩu giải mã bên dưới rồi bấm Nhập lại.',
      });
      return;
    }
    if (res.entries.length === 0) {
      setImportBanner({
        kind: 'err',
        msg: res.errors[0] || 'Không tìm thấy tài khoản 2FA hợp lệ.',
      });
      return;
    }
    setImportNeedsPwd(false);
    setImportBackupPwd('');
    const { addedCount, updatedCount } = await handleAddEntries(res.entries);
    setImportText('');
    setImportBanner({
      kind: 'ok',
      msg: `Nguồn ${res.sourceFormat}: đã thêm ${addedCount} mới, cập nhật ${updatedCount} tài khoản.`,
    });
  };

  const handleGenerateMigrationQrs = async () => {
    if (exportTargetEntries.length === 0) return;
    const chunks = encodeGoogleMigrationChunks(exportTargetEntries, 8);
    const urls = await Promise.all(chunks.map((uri) => generateQrDataUrl(uri, 280)));
    setMigrationQrUrls(urls);
    setExportStatus(`Đã tạo ${urls.length} mã QR Google Migration cho ${exportTargetEntries.length} tài khoản.`);
  };

  const handleGenerateQrSheet = async () => {
    if (exportTargetEntries.length === 0) return;
    const items = exportTargetEntries.map((e) => ({
      issuer: e.issuer,
      account: e.account,
      uri: buildOtpAuthUri(e),
      secret: e.secret,
    }));
    const pngUrl = await generateQrSheetPngDataUrl(items);
    setSheetPreviewUrl(pngUrl);
    setExportStatus(`Đã tạo bảng ảnh QR cho ${items.length} tài khoản.`);
  };

  const handleExportEncrypted = async () => {
    if (exportTargetEntries.length === 0) return;
    try {
      const json = await exportEncryptedBackupJson(exportTargetEntries, exportPwd);
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadTextFile(`vaultkey-2fa-encrypted-${dateStr}.json`, json, 'application/json');
      setExportStatus('Đã tải xuống file sao lưu mã hoá AES-256-GCM.');
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Lỗi mã hoá');
    }
  };

  const handleSaveEdit = async (updated: VaultEntry) => {
    const current = await getVaultEntries();
    await setVaultEntries(current.map((e) => (e.id === updated.id ? updated : e)));
    await refreshState();
  };

  const handleDeleteEntry = async (entry: VaultEntry) => {
    if (!window.confirm(`Xoá 2FA của "${entry.issuer} (${entry.account})"?`)) return;
    const current = await getVaultEntries();
    await setVaultEntries(current.filter((e) => e.id !== entry.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(entry.id);
      return next;
    });
    await refreshState();
  };

  const handleTogglePin = async (entry: VaultEntry) => {
    const current = await getVaultEntries();
    await setVaultEntries(
      current.map((e) => (e.id === entry.id ? { ...e, pinned: !e.pinned } : e))
    );
    await refreshState();
  };

  const updateSetting = async <K extends keyof VaultSettings>(key: K, val: VaultSettings[K]) => {
    const next = await setVaultSettings({ [key]: val });
    setSettings(next);
    applyTheme(next.theme);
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
      setUnlockError(res.error || 'Mật khẩu không đúng');
    }
  };

  if (locked) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div className="modal-card" style={{ maxWidth: 400, textAlign: 'center' }}>
          <Lock size={34} style={{ color: 'var(--accent)', marginBottom: 10 }} />
          <h2 style={{ margin: '0 0 6px' }}>VaultKey 2FA đang khoá</h2>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-secondary)' }}>
            Nhập mật khẩu để truy cập kho 2FA và quản lý sao lưu.
          </p>
          <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="password"
              className="input"
              placeholder="Mật khẩu mở khoá..."
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              autoFocus
            />
            {unlockError && <div style={{ color: '#f87171', fontSize: 12.5 }}>{unlockError}</div>}
            <button type="submit" className="btn btn-primary" style={{ padding: 10 }}>
              <Unlock size={15} /> Mở khoá
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Top Bar */}
      <header
        style={{
          background: 'var(--bg-secondary)',
          borderBottom: '1px solid var(--border)',
          padding: '14px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ShieldCheck size={22} />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17 }}>VaultKey 2FA — Trung tâm Quản lý</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {entries.length} tài khoản • Tự động nhận diện & điền mã 2FA: {settings.autoFillEnabled ? 'Đang bật' : 'Đang tắt'}
            </div>
          </div>
        </div>

        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              ['accounts', 'Kho 2FA', Shield],
              ['import', 'Thêm & Nhập QR/Key', Upload],
              ['export', 'Xuất QR & Chuyển máy', QrCode],
              ['autofill', 'Tự động điền', Activity],
              ['settings', 'Cài đặt', Settings],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              className={`btn ${navTab === id ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setNavTab(id)}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </nav>
      </header>

      <main style={{ maxWidth: 1140, width: '100%', margin: '0 auto', padding: '24px 20px', flex: 1 }}>
        {/* TAB: ACCOUNTS */}
        {navTab === 'accounts' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 440 }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: 12,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 36 }}
                  placeholder="Tìm theo dịch vụ, email, domain, alias..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {entries.length > 0 && (
                  <>
                    <button
                      className="btn btn-outline"
                      onClick={() => {
                        if (selectedIds.size === filteredEntries.length) {
                          setSelectedIds(new Set());
                        } else {
                          setSelectedIds(new Set(filteredEntries.map((e) => e.id)));
                        }
                      }}
                    >
                      {selectedIds.size === filteredEntries.length && filteredEntries.length > 0
                        ? 'Bỏ chọn tất cả'
                        : `Chọn tất cả (${filteredEntries.length})`}
                    </button>
                    {selectedIds.size > 0 && (
                      <button
                        className="btn btn-outline"
                        onClick={() => {
                          setExportScope('selected');
                          setNavTab('export');
                        }}
                      >
                        <QrCode size={14} /> Xuất {selectedIds.size} mục đã chọn
                      </button>
                    )}
                  </>
                )}
                <button className="btn btn-primary" onClick={() => setShowAddModal('image')}>
                  <Plus size={15} /> Thêm tài khoản 2FA
                </button>
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  borderRadius: 16,
                  padding: '48px 20px',
                  textAlign: 'center',
                }}
              >
                <QrCode size={44} style={{ color: 'var(--accent)', marginBottom: 12 }} />
                <h3 style={{ margin: '0 0 6px' }}>
                  {entries.length === 0 ? 'Kho 2FA đang trống' : 'Không tìm thấy tài khoản phù hợp'}
                </h3>
                <p style={{ margin: '0 0 18px', color: 'var(--text-secondary)', fontSize: 13.5 }}>
                  Hãy thêm mã QR từ ảnh, dán chuỗi khoá hoặc quét trực tiếp từ màn hình web.
                </p>
                <button className="btn btn-primary" onClick={() => setNavTab('import')}>
                  <Upload size={14} /> Đi tới Thêm & Nhập QR
                </button>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                  gap: 12,
                }}
              >
                {filteredEntries.map((entry) => {
                  const otp = codes[entry.id];
                  const color = getIssuerColor(entry.issuer);
                  const selected = selectedIds.has(entry.id);
                  const isCopied = copiedId === entry.id;

                  return (
                    <div
                      key={entry.id}
                      style={{
                        background: 'var(--bg-secondary)',
                        border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                        borderRadius: 14,
                        padding: 14,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            if (e.target.checked) next.add(entry.id);
                            else next.delete(entry.id);
                            setSelectedIds(next);
                          }}
                        />
                        <div
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 10,
                            background: `${color}22`,
                            color,
                            border: `1px solid ${color}44`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            fontSize: 13,
                            flexShrink: 0,
                          }}
                        >
                          {entry.issuer.slice(0, 2).toUpperCase()}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {entry.issuer}
                            </span>
                            {entry.pinned && <Star size={12} fill="#f59e0b" color="#f59e0b" />}
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-secondary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {entry.account}
                          </div>
                        </div>

                        <CountdownRing
                          remaining={otp?.remainingSeconds ?? 30}
                          period={otp?.period ?? 30}
                          size={32}
                        />
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          background: 'var(--bg-primary)',
                          borderRadius: 10,
                          padding: '8px 12px',
                        }}
                      >
                        <button
                          onClick={async () => {
                            if (!otp) return;
                            await navigator.clipboard.writeText(otp.code);
                            setCopiedId(entry.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <span
                            className="mono"
                            style={{
                              fontSize: 22,
                              fontWeight: 800,
                              letterSpacing: '0.06em',
                              color: isCopied ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            {otp ? formatOtpCode(otp.code) : '••• •••'}
                          </span>
                          {isCopied ? (
                            <span className="pill pill-accent">
                              <Check size={11} /> Đã chép
                            </span>
                          ) : (
                            <Copy size={13} style={{ color: 'var(--text-muted)' }} />
                          )}
                        </button>

                        <div style={{ display: 'flex', gap: 2 }}>
                          <button
                            className="btn-icon"
                            onClick={() => setQrModalEntry(entry)}
                            title="Xem & Xuất QR / Khoá"
                          >
                            <QrCode size={15} />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() => setEditModalEntry(entry)}
                            title="Chỉnh sửa domain & alias"
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() => handleTogglePin(entry)}
                            title="Ghim lên đầu"
                          >
                            <Star size={15} color={entry.pinned ? '#f59e0b' : 'currentColor'} />
                          </button>
                          <button
                            className="btn-icon"
                            onClick={() => handleDeleteEntry(entry)}
                            title="Xoá"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {entry.domains.slice(0, 3).map((d) => (
                          <span key={d} className="pill">
                            {d}
                          </span>
                        ))}
                        {entry.loginAliases.map((a) => (
                          <span key={a} className="pill pill-accent">
                            alias: {a}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: IMPORT */}
        {navTab === 'import' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
            {importBanner && (
              <div
                style={{
                  gridColumn: '1 / -1',
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: importBanner.kind === 'ok' ? 'var(--accent-soft)' : 'var(--danger-soft)',
                  color: importBanner.kind === 'ok' ? 'var(--accent)' : '#fca5a5',
                  fontWeight: 600,
                  fontSize: 13.5,
                }}
              >
                {importBanner.msg}
              </div>
            )}

            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                <ImagePlus size={18} color="var(--accent)" /> Nhập từ Ảnh QR hoặc Dán Ảnh (Ctrl+V)
              </div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                Chọn 1 hoặc nhiều file ảnh chứa mã QR (hỗ trợ cả QR `otpauth://` thông thường và QR Google Authenticator Migration `otpauth-migration://`). Hoặc chụp màn hình bằng Win+Shift+S rồi bấm <strong>Ctrl+V</strong> ngay tại trang này!
              </p>
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files.length) void handleImportQrFiles(e.dataTransfer.files);
                }}
                style={{
                  border: '2px dashed var(--border-strong)',
                  borderRadius: 12,
                  padding: '34px 20px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: 'var(--bg-primary)',
                }}
              >
                <Upload size={28} style={{ color: 'var(--accent)', marginBottom: 8 }} />
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Chọn ảnh QR hoặc kéo thả vào đây</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>PNG, JPG, WebP, SVG</div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files?.length) void handleImportQrFiles(e.target.files);
                  }}
                />
              </label>

              <button className="btn btn-outline" onClick={() => setShowAddModal('manual')}>
                <KeyRound size={14} /> Hoặc nhập thủ công từng khoá (Form chi tiết)
              </button>
            </div>

            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                <FileText size={18} color="var(--accent)" /> Nhập Chuỗi Khoá / URI / File Backup
              </div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                Hỗ trợ danh sách `otpauth://`, `otpauth-migration://`, khoá Base32, và file JSON từ VaultKey, 2FAS, Aegis, Bitwarden hoặc Authenticator Extension.
              </p>
              <textarea
                className="textarea mono"
                rows={7}
                placeholder={'Dán nhiều dòng otpauth://... hoặc nội dung JSON sao lưu tại đây...'}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />
              {importNeedsPwd && (
                <input
                  type="password"
                  className="input"
                  placeholder="Nhập mật khẩu của file backup mã hoá..."
                  value={importBackupPwd}
                  onChange={(e) => setImportBackupPwd(e.target.value)}
                />
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <label className="btn btn-outline">
                  <Upload size={14} /> Mở file (.json / .txt)
                  <input
                    type="file"
                    accept=".json,.txt,.2fa"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setImportText(await f.text());
                    }}
                  />
                </label>
                <button
                  className="btn btn-primary"
                  disabled={!importText.trim()}
                  onClick={handleImportTextSubmit}
                >
                  <Check size={14} /> Nhập vào kho 2FA
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB: EXPORT & TRANSFER */}
        {navTab === 'export' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 14,
                padding: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Phạm vi xuất dữ liệu chuyển máy</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Đang chọn xuất {exportTargetEntries.length} tài khoản 2FA.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className={`btn ${exportScope === 'all' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setExportScope('all')}
                >
                  Tất cả ({entries.length})
                </button>
                <button
                  className={`btn ${exportScope === 'selected' ? 'btn-primary' : 'btn-outline'}`}
                  disabled={selectedIds.size === 0}
                  onClick={() => setExportScope('selected')}
                >
                  Đã chọn ({selectedIds.size})
                </button>
              </div>
            </div>

            {exportStatus && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {exportStatus}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
              {/* Export QR Images */}
              <div
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  borderRadius: 16,
                  padding: 20,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ImageDown size={18} color="var(--accent)" /> Xuất Hình Ảnh QR
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  Quét trực tiếp bằng điện thoại / máy khác hoặc tải xuống thành file ảnh PNG để lưu trữ hoặc chuyển máy.
                </p>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-primary"
                    disabled={exportTargetEntries.length === 0}
                    onClick={handleGenerateQrSheet}
                  >
                    <ImageDown size={14} /> Tạo Bảng Ảnh QR (.png)
                  </button>
                  <button
                    className="btn btn-outline"
                    disabled={exportTargetEntries.length === 0}
                    onClick={handleGenerateMigrationQrs}
                  >
                    <Smartphone size={14} /> Tạo QR Google Migration
                  </button>
                </div>

                {sheetPreviewUrl && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        downloadDataUrl(
                          `vaultkey-qr-sheet-${new Date().toISOString().slice(0, 10)}.png`,
                          sheetPreviewUrl
                        )
                      }
                    >
                      <Download size={14} /> Tải ảnh Bảng QR xuống máy
                    </button>
                    <img
                      src={sheetPreviewUrl}
                      alt="QR Sheet"
                      style={{
                        width: '100%',
                        maxHeight: 320,
                        objectFit: 'contain',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: '#fff',
                      }}
                    />
                  </div>
                )}

                {migrationQrUrls.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 6 }}>
                    {migrationQrUrls.map((url, idx) => (
                      <div
                        key={idx}
                        style={{
                          background: '#fff',
                          color: '#0f172a',
                          padding: 10,
                          borderRadius: 12,
                          textAlign: 'center',
                        }}
                      >
                        <img src={url} alt={`Migration QR ${idx + 1}`} style={{ width: 190, height: 190, display: 'block' }} />
                        <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 4 }}>
                          Batch {idx + 1}/{migrationQrUrls.length}
                        </div>
                        <button
                          className="btn btn-outline"
                          style={{ marginTop: 6, color: '#0f172a', borderColor: '#cbd5e1', fontSize: 11 }}
                          onClick={() => downloadDataUrl(`2fa-migration-${idx + 1}.png`, url)}
                        >
                          <Download size={12} /> Tải PNG
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Export Key Strings / Backups */}
              <div
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  borderRadius: 16,
                  padding: 20,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileJson size={18} color="var(--accent)" /> Xuất Khoá Ký Tự & Sao Lưu File
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>1. Chuỗi URI chuẩn (`otpauth://`)</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-outline"
                      disabled={exportTargetEntries.length === 0}
                      onClick={async () => {
                        await navigator.clipboard.writeText(exportOtpAuthText(exportTargetEntries));
                        setExportStatus('Đã sao chép toàn bộ chuỗi khoá otpauth:// vào Clipboard.');
                      }}
                    >
                      <Copy size={14} /> Chép tất cả URI
                    </button>
                    <button
                      className="btn btn-outline"
                      disabled={exportTargetEntries.length === 0}
                      onClick={() => {
                        downloadTextFile(
                          `vaultkey-otpauth-${new Date().toISOString().slice(0, 10)}.txt`,
                          exportOtpAuthText(exportTargetEntries)
                        );
                        setExportStatus('Đã tải xuống file .txt chứa các chuỗi khoá otpauth://.');
                      }}
                    >
                      <Download size={14} /> Tải file .txt
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    2. JSON đầy đủ (Giữ nguyên Domain & Alias tự điền)
                  </div>
                  <button
                    className="btn btn-outline"
                    style={{ alignSelf: 'flex-start' }}
                    disabled={exportTargetEntries.length === 0}
                    onClick={() => {
                      downloadTextFile(
                        `vaultkey-backup-${new Date().toISOString().slice(0, 10)}.json`,
                        exportJsonBackup(exportTargetEntries, settings),
                        'application/json'
                      );
                      setExportStatus('Đã tải xuống bản sao lưu JSON đầy đủ.');
                    }}
                  >
                    <Download size={14} /> Tải file JSON không mã hoá
                  </button>
                </div>

                <div
                  style={{
                    borderTop: '1px solid var(--border)',
                    paddingTop: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>
                    3. Sao lưu Mã Hoá AES-256-GCM (Khuyên dùng khi chuyển máy)
                  </div>
                  <input
                    type="password"
                    className="input"
                    placeholder="Đặt mật khẩu bảo vệ file sao lưu (tối thiểu 4 ký tự)..."
                    value={exportPwd}
                    onChange={(e) => setExportPwd(e.target.value)}
                  />
                  <button
                    className="btn btn-primary"
                    style={{ alignSelf: 'flex-start' }}
                    disabled={exportTargetEntries.length === 0 || exportPwd.length < 4}
                    onClick={handleExportEncrypted}
                  >
                    <Lock size={14} /> Tải file sao lưu có mã hoá
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB: AUTOFILL & DIAGNOSTICS */}
        {navTab === 'autofill' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 15 }}>Quy tắc Tự Nhận Diện & Tự Điền 2FA</div>

              {(
                [
                  [
                    'autoFillEnabled',
                    'Bật tự động điền mã 2FA',
                    'Tự động điền mã 6/8 số ngay khi trang yêu cầu bước xác thực 2FA.',
                  ],
                  [
                    'autoDetectAccount',
                    'Tự nhận diện tài khoản đang đăng nhập',
                    'Ghi nhớ email/username bạn vừa nhập ở bước trước hoặc đọc email hiển thị trên trang 2FA để chọn đúng 1 trong hàng chục tài khoản của bạn.',
                  ],
                  [
                    'showFloatingPicker',
                    'Hiện bảng chọn nhanh khi có nhiều tài khoản trùng trang',
                    'Nếu trang 2FA không hiển thị email nào để phân biệt, hiện danh sách gọn ngay cạnh ô nhập để chọn bằng 1 click.',
                  ],
                  [
                    'autoLearnDomains',
                    'Tự học Domain & Alias đăng nhập',
                    'Khi bạn chọn thủ công 1 tài khoản để điền, VaultKey tự nhớ domain & tên đăng nhập đó cho các lần đăng nhập sau.',
                  ],
                  [
                    'autoSubmitAfterFill',
                    'Tự bấm Xác nhận (Submit) sau khi điền',
                    'Tuỳ chọn tự động bấm nút Tiếp tục / Xác minh sau khi điền mã (nên tắt nếu bạn muốn kiểm tra trước khi gửi).',
                  ],
                ] as const
              ).map(([key, title, desc]) => (
                <label
                  key={key}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: 10,
                    borderRadius: 10,
                    background: 'var(--bg-primary)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(settings[key])}
                    onChange={(e) => void updateSetting(key, e.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{desc}</div>
                  </div>
                </label>
              ))}
            </div>

            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Nhật ký nhận diện gần đây</div>
                <button className="btn btn-outline" onClick={() => void refreshDiagnostics()}>
                  <RefreshCw size={13} /> Làm mới
                </button>
              </div>
              {diagnostics.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '20px 0' }}>
                  Chưa có trang xác thực 2FA nào được phát hiện trong phiên trình duyệt này. Khi bạn mở một trang đăng nhập bước 2FA, chi tiết nhận diện tài khoản sẽ hiển thị tại đây.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 420, overflowY: 'auto' }}>
                  {diagnostics.map((d) => (
                    <div
                      key={`${d.tabId}-${d.timestamp}`}
                      style={{
                        background: 'var(--bg-primary)',
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        padding: 12,
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <strong>{d.hostname}</strong>
                        <span className="pill pill-accent">{d.status}</span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                        Ô OTP: {d.otpFieldsFound} • Email/ID trên trang: {d.extractedIdentifiers.join(', ') || 'Không có'}
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                        Gợi ý từ bước đăng nhập trước: {d.hintIdentifiers.join(', ') || 'Không có'}
                      </div>
                      {d.selectedLabel && (
                        <div style={{ color: 'var(--accent)', fontWeight: 600, marginTop: 4 }}>
                          Đã chọn: {d.selectedLabel}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: SETTINGS */}
        {navTab === 'settings' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 15 }}>Giao diện & Ngôn ngữ</div>
              <div>
                <label className="field-label">Chủ đề màu sắc</label>
                <select
                  className="select"
                  value={settings.theme}
                  onChange={(e) => void updateSetting('theme', e.target.value as VaultSettings['theme'])}
                >
                  <option value="dark">Tối (Dark)</option>
                  <option value="light">Sáng (Light)</option>
                  <option value="system">Theo hệ thống</option>
                </select>
              </div>
              <div>
                <label className="field-label">Ngôn ngữ Popup</label>
                <select
                  className="select"
                  value={settings.language}
                  onChange={(e) => void updateSetting('language', e.target.value as VaultSettings['language'])}
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            <div
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                borderRadius: 16,
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 15 }}>Khoá bảo vệ tuỳ chọn</div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Mặc định <strong>Tắt</strong> để mỗi khi bạn mở máy tính lên là tiện ích tự động nhận diện và điền 2FA ngay lập tức. Nếu bật khoá, bạn cần nhập mật khẩu 1 lần sau mỗi lần khởi động lại trình duyệt.
              </p>

              {settings.lockEnabled ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-danger"
                    onClick={async () => {
                      await setLockMetadata(null);
                      await setSessionUnlocked(true);
                      await updateSetting('lockEnabled', false);
                      setLockMsg('Đã tắt khoá mật khẩu — tự động điền luôn sẵn sàng khi mở máy.');
                    }}
                  >
                    Tắt khoá mật khẩu
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="password"
                    className="input"
                    placeholder="Đặt mật khẩu khoá (tối thiểu 4 ký tự)..."
                    value={newLockPwd}
                    onChange={(e) => setNewLockPwd(e.target.value)}
                  />
                  <button
                    className="btn btn-primary"
                    disabled={newLockPwd.length < 4}
                    onClick={async () => {
                      const meta = await createLockMetadata(newLockPwd);
                      await setLockMetadata(meta);
                      await setSessionUnlocked(true);
                      await updateSetting('lockEnabled', true);
                      setNewLockPwd('');
                      setLockMsg('Đã bật khoá bảo vệ bằng mật khẩu.');
                    }}
                  >
                    Bật khoá
                  </button>
                </div>
              )}

              {lockMsg && (
                <div style={{ fontSize: 12.5, color: 'var(--accent)', fontWeight: 600 }}>{lockMsg}</div>
              )}
            </div>
          </div>
        )}
      </main>

      {showAddModal && (
        <AddAccountModal
          initialTab={showAddModal}
          onClose={() => setShowAddModal(null)}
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
