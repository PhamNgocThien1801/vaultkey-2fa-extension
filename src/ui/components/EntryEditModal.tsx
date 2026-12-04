import { Save, X } from 'lucide-react';
import React, { useState } from 'react';
import type { AutoFillMode, VaultEntry } from '../../core/types';

interface EntryEditModalProps {
  entry: VaultEntry;
  onClose: () => void;
  onSave: (updated: VaultEntry) => Promise<void>;
}

export const EntryEditModal: React.FC<EntryEditModalProps> = ({
  entry,
  onClose,
  onSave,
}) => {
  const [issuer, setIssuer] = useState(entry.issuer);
  const [account, setAccount] = useState(entry.account);
  const [domainsStr, setDomainsStr] = useState(entry.domains.join(', '));
  const [aliasesStr, setAliasesStr] = useState(entry.loginAliases.join(', '));
  const [tagsStr, setTagsStr] = useState(entry.tags.join(', '));
  const [autoFillMode, setAutoFillMode] = useState<AutoFillMode>(entry.autoFillMode || 'auto');
  const [autoSubmit, setAutoSubmit] = useState(Boolean(entry.autoSubmit));
  const [notes, setNotes] = useState(entry.notes || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated: VaultEntry = {
        ...entry,
        issuer: issuer.trim() || entry.issuer,
        account: account.trim() || entry.account,
        domains: Array.from(
          new Set(
            domainsStr
              .split(/[\s,]+/)
              .map((d) => d.trim().toLowerCase())
              .filter(Boolean)
          )
        ),
        loginAliases: Array.from(
          new Set(
            aliasesStr
              .split(/[\n,]+/)
              .map((a) => a.trim())
              .filter(Boolean)
          )
        ),
        tags: Array.from(
          new Set(
            tagsStr
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          )
        ),
        autoFillMode,
        autoSubmit,
        notes: notes.trim() || undefined,
        updatedAt: Date.now(),
      };
      await onSave(updated);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">Chỉnh sửa tài khoản 2FA</h3>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>
              <label className="field-label">Dịch vụ (Issuer)</label>
              <input
                className="input"
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label">Tài khoản chính</label>
              <input
                className="input"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="field-label">Domain nhận diện tự điền (cách nhau bởi dấu phẩy)</label>
            <input
              className="input"
              placeholder="google.com, accounts.google.com"
              value={domainsStr}
              onChange={(e) => setDomainsStr(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label">
              Tên đăng nhập phụ / Aliases (email, username, SĐT dùng khi đăng nhập)
            </label>
            <input
              className="input"
              placeholder="vd: alias@company.com, username_phu"
              value={aliasesStr}
              onChange={(e) => setAliasesStr(e.target.value)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>
              <label className="field-label">Chế độ tự động điền</label>
              <select
                className="select"
                value={autoFillMode}
                onChange={(e) => setAutoFillMode(e.target.value as AutoFillMode)}
              >
                <option value="auto">Tự động điền khi khớp</option>
                <option value="ask">Luôn hiện danh sách chọn</option>
                <option value="off">Tắt tự động điền</option>
              </select>
            </div>
            <div>
              <label className="field-label">Nhãn (Tags)</label>
              <input
                className="input"
                placeholder="Work, Personal..."
                value={tagsStr}
                onChange={(e) => setTagsStr(e.target.value)}
              />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoSubmit}
              onChange={(e) => setAutoSubmit(e.target.checked)}
            />
            Tự bấm nút Xác nhận / Submit sau khi điền mã cho tài khoản này
          </label>

          <div>
            <label className="field-label">Ghi chú</label>
            <textarea
              className="textarea"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Huỷ
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={14} /> Lưu thay đổi
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
