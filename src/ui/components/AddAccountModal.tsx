import { Check, ClipboardPaste, ImagePlus, KeyRound, Monitor, Plus, Upload, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { parseAnyImportText } from '../../core/backup';
import { inferDomainsForIssuer } from '../../core/domain-map';
import { isValidBase32, normalizeBase32 } from '../../core/otp';
import { decodeQrFromBlob } from '../../core/qr';
import type { OtpAlgorithm, OtpType, ParsedOtpInput } from '../../core/types';

interface AddAccountModalProps {
  onClose: () => void;
  onAddEntries: (entries: ParsedOtpInput[]) => Promise<{ addedCount: number; updatedCount: number }>;
  initialTab?: 'image' | 'text' | 'manual';
  defaultDomain?: string;
}

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  onClose,
  onAddEntries,
  initialTab = 'image',
  defaultDomain = '',
}) => {
  const [tab, setTab] = useState<'image' | 'text' | 'manual'>(initialTab);
  const [textInput, setTextInput] = useState('');
  const [backupPassword, setBackupPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);

  // Manual entry fields
  const [issuer, setIssuer] = useState('');
  const [account, setAccount] = useState('');
  const [secret, setSecret] = useState('');
  const [type, setType] = useState<OtpType>('totp');
  const [algorithm, setAlgorithm] = useState<OtpAlgorithm>('SHA1');
  const [digits, setDigits] = useState(6);
  const [period, setPeriod] = useState(30);
  const [domainsStr, setDomainsStr] = useState(defaultDomain);
  const [aliasesStr, setAliasesStr] = useState('');

  const [previewEntries, setPreviewEntries] = useState<ParsedOtpInput[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const decodeImageFiles = async (files: File[] | FileList) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const foundParsed: ParsedOtpInput[] = [];
      const errors: string[] = [];

      for (const file of Array.from(files)) {
        const texts = await decodeQrFromBlob(file);
        if (texts.length === 0) {
          errors.push(`Không tìm thấy mã QR trong ảnh "${file.name || 'clipboard'}"`);
          continue;
        }
        for (const raw of texts) {
          const res = await parseAnyImportText(raw);
          foundParsed.push(...res.entries);
          errors.push(...res.errors);
        }
      }

      if (foundParsed.length > 0) {
        setPreviewEntries((prev) => [...prev, ...foundParsed]);
        setStatusMsg(`Đã đọc được ${foundParsed.length} tài khoản 2FA từ ảnh QR.`);
      } else {
        setErrorMsg(errors[0] || 'Không giải mã được mã QR 2FA hợp lệ.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi đọc ảnh QR');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        setTab('image');
        void decodeImageFiles(imageFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const handleParseText = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await parseAnyImportText(
        textInput,
        needsPassword ? backupPassword : undefined
      );
      if (res.needsPassword) {
        setNeedsPassword(true);
        setStatusMsg('File sao lưu có mã hoá — vui lòng nhập mật khẩu để giải mã.');
        return;
      }
      if (res.entries.length === 0) {
        setErrorMsg(res.errors[0] || 'Không tìm thấy khoá 2FA hợp lệ trong nội dung đã nhập.');
        return;
      }
      setNeedsPassword(false);
      // If user pasted a single raw Base32 secret, switch to Manual tab pre-filled so they can name it cleanly!
      if (res.sourceFormat === 'Raw Base32 Secret' && res.entries.length === 1) {
        setSecret(res.entries[0].secret);
        setTab('manual');
        setStatusMsg('Đã nhận khoá Base32 — hãy đặt tên dịch vụ & tài khoản rồi bấm Lưu.');
        return;
      }
      setPreviewEntries(res.entries);
      setStatusMsg(`Đã nhận diện ${res.entries.length} tài khoản (${res.sourceFormat}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể phân tích chuỗi khoá');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPreview = async () => {
    if (previewEntries.length === 0) return;
    setBusy(true);
    try {
      const { addedCount, updatedCount } = await onAddEntries(previewEntries);
      setStatusMsg(`Đã thêm ${addedCount} mới, cập nhật ${updatedCount} tài khoản.`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu tài khoản');
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanedSecret = normalizeBase32(secret);
    if (!isValidBase32(cleanedSecret)) {
      setErrorMsg('Khoá bí mật Base32 không hợp lệ (chỉ gồm A-Z và 2-7, tối thiểu 8 ký tự).');
      return;
    }
    const finalIssuer = issuer.trim() || 'Service';
    const finalAccount = account.trim() || finalIssuer;
    const domains = domainsStr
      .split(/[\s,]+/)
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    const loginAliases = aliasesStr
      .split(/[\n,]+/)
      .map((a) => a.trim())
      .filter(Boolean);

    setBusy(true);
    try {
      await onAddEntries([
        {
          issuer: finalIssuer,
          account: finalAccount,
          secret: cleanedSecret,
          type,
          algorithm,
          digits,
          period,
          counter: 0,
          domains: domains.length > 0 ? domains : inferDomainsForIssuer(finalIssuer, finalAccount),
          loginAliases,
        },
      ]);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu tài khoản');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">Thêm / Nhập tài khoản 2FA</h3>
          <button className="btn-icon" onClick={onClose} title="Đóng">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            className={`btn ${tab === 'image' ? 'btn-primary' : 'btn-outline'}`}
            style={{ flex: 1 }}
            onClick={() => setTab('image')}
          >
            <ImagePlus size={14} /> Ảnh QR
          </button>
          <button
            className={`btn ${tab === 'text' ? 'btn-primary' : 'btn-outline'}`}
            style={{ flex: 1 }}
            onClick={() => setTab('text')}
          >
            <ClipboardPaste size={14} /> Chuỗi / File
          </button>
          <button
            className={`btn ${tab === 'manual' ? 'btn-primary' : 'btn-outline'}`}
            style={{ flex: 1 }}
            onClick={() => setTab('manual')}
          >
            <KeyRound size={14} /> Thủ công
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              background: 'var(--danger-soft)',
              color: '#fca5a5',
              padding: '8px 10px',
              borderRadius: 8,
              fontSize: 12.5,
              marginBottom: 12,
            }}
          >
            {errorMsg}
          </div>
        )}

        {statusMsg && (
          <div
            style={{
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              padding: '8px 10px',
              borderRadius: 8,
              fontSize: 12.5,
              marginBottom: 12,
            }}
          >
            {statusMsg}
          </div>
        )}

        {previewEntries.length > 0 ? (
          <div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
              Xem trước ({previewEntries.length} tài khoản):
            </div>
            <div
              style={{
                maxHeight: 220,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginBottom: 14,
              }}
            >
              {previewEntries.map((item, idx) => (
                <div
                  key={`${item.secret}-${idx}`}
                  style={{
                    background: 'var(--bg-primary)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: '8px 10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{item.issuer}</div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.account}
                    </div>
                  </div>
                  <span className="pill">{item.type.toUpperCase()}</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                className="btn btn-outline"
                onClick={() => {
                  setPreviewEntries([]);
                  setStatusMsg(null);
                }}
              >
                Chọn lại
              </button>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={handleConfirmPreview}
              >
                <Check size={14} /> Lưu {previewEntries.length} tài khoản
              </button>
            </div>
          </div>
        ) : (
          <>
            {tab === 'image' && (
              <div>
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files.length > 0) {
                      void decodeImageFiles(e.dataTransfer.files);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    border: '2px dashed var(--border-strong)',
                    borderRadius: 12,
                    padding: '28px 16px',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: 'var(--bg-primary)',
                  }}
                >
                  <Upload size={26} style={{ color: 'var(--accent)', marginBottom: 8 }} />
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                    Chọn ảnh QR hoặc kéo thả vào đây
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Hỗ trợ PNG, JPG, WebP, SVG • Hoặc bấm <strong>Ctrl+V</strong> để dán ảnh chụp màn hình!
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void decodeImageFiles(e.target.files);
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ width: '100%', marginTop: 10 }}
                  onClick={() => {
                    window.open(chrome.runtime.getURL('scanner.html'), '_blank');
                  }}
                >
                  <Monitor size={14} /> Mở trình quét toàn màn hình / cửa sổ khác
                </button>
              </div>
            )}

            {tab === 'text' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <label className="field-label">
                    Dán URI otpauth://, Google Migration, khoá Base32 hoặc JSON sao lưu
                  </label>
                  <textarea
                    className="textarea mono"
                    rows={5}
                    placeholder={'otpauth://totp/Google:thien@gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=Google\nhoặc otpauth-migration://offline?data=...\nhoặc chuỗi khoá JBSWY3DPEHPK3PXP'}
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                  />
                </div>
                {needsPassword && (
                  <div>
                    <label className="field-label">Mật khẩu giải mã file backup</label>
                    <input
                      type="password"
                      className="input"
                      value={backupPassword}
                      onChange={(e) => setBackupPassword(e.target.value)}
                      placeholder="Nhập mật khẩu sao lưu..."
                    />
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="btn btn-outline" style={{ fontSize: 12 }}>
                    <Upload size={13} /> Đọc từ file (.txt / .json)
                    <input
                      type="file"
                      accept=".txt,.json,.2fa"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const content = await f.text();
                        setTextInput(content);
                      }}
                    />
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={busy || !textInput.trim()}
                    onClick={handleParseText}
                  >
                    Phân tích & Nhập
                  </button>
                </div>
              </div>
            )}

            {tab === 'manual' && (
              <form
                onSubmit={handleManualSubmit}
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="field-label">Dịch vụ (Issuer) *</label>
                    <input
                      className="input"
                      placeholder="Google, GitHub, Shopee..."
                      value={issuer}
                      onChange={(e) => setIssuer(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label">Tài khoản / Email *</label>
                    <input
                      className="input"
                      placeholder="user@gmail.com"
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="field-label">Khoá bí mật (Base32 Secret Key) *</label>
                  <input
                    className="input mono"
                    placeholder="JBSW Y3DP EHPK 3PXP..."
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="field-label">Domain tự động điền</label>
                    <input
                      className="input"
                      placeholder="google.com, github.com"
                      value={domainsStr}
                      onChange={(e) => setDomainsStr(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label">Tên đăng nhập phụ (Aliases)</label>
                    <input
                      className="input"
                      placeholder="username, SĐT..."
                      value={aliasesStr}
                      onChange={(e) => setAliasesStr(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                  <div>
                    <label className="field-label">Loại</label>
                    <select
                      className="select"
                      value={type}
                      onChange={(e) => setType(e.target.value as OtpType)}
                    >
                      <option value="totp">TOTP</option>
                      <option value="hotp">HOTP</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Thuật toán</label>
                    <select
                      className="select"
                      value={algorithm}
                      onChange={(e) => setAlgorithm(e.target.value as OtpAlgorithm)}
                    >
                      <option value="SHA1">SHA1</option>
                      <option value="SHA256">SHA256</option>
                      <option value="SHA512">SHA512</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Số chữ số</label>
                    <select
                      className="select"
                      value={digits}
                      onChange={(e) => setDigits(Number(e.target.value))}
                    >
                      <option value={6}>6</option>
                      <option value={7}>7</option>
                      <option value={8}>8</option>
                      <option value={5}>5 (Steam)</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Chu kỳ (s)</label>
                    <input
                      type="number"
                      className="input"
                      min={10}
                      max={300}
                      value={period}
                      onChange={(e) => setPeriod(Number(e.target.value) || 30)}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <button type="button" className="btn btn-outline" onClick={onClose}>
                    Huỷ
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    <Plus size={14} /> Thêm tài khoản
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};
