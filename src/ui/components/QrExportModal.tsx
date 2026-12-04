import { Check, Copy, Download, Eye, EyeOff, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { buildOtpAuthUri } from '../../core/otp';
import { generateQrDataUrl } from '../../core/qr';
import type { VaultEntry } from '../../core/types';

interface QrExportModalProps {
  entry: VaultEntry;
  onClose: () => void;
}

export const QrExportModal: React.FC<QrExportModalProps> = ({ entry, onClose }) => {
  const [qrUrl, setQrUrl] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const uri = buildOtpAuthUri(entry);

  useEffect(() => {
    void generateQrDataUrl(uri, 280).then(setQrUrl);
  }, [uri]);

  const copyText = async (val: string, field: string) => {
    await navigator.clipboard.writeText(val);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const downloadPng = () => {
    if (!qrUrl) return;
    const a = document.createElement('a');
    a.href = qrUrl;
    const safeName = `${entry.issuer}-${entry.account}`.replace(/[^a-zA-Z0-9._-]+/g, '_');
    a.download = `2fa-qr-${safeName}.png`;
    a.click();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">{entry.issuer}</h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{entry.account}</div>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            marginBottom: 14,
          }}
        >
          {qrUrl ? (
            <div
              style={{
                background: '#ffffff',
                padding: 10,
                borderRadius: 14,
                border: '1px solid var(--border)',
              }}
            >
              <img src={qrUrl} alt="2FA QR Code" style={{ width: 220, height: 220, display: 'block' }} />
            </div>
          ) : (
            <div style={{ width: 220, height: 220 }} />
          )}

          <button className="btn btn-primary" onClick={downloadPng} disabled={!qrUrl}>
            <Download size={14} /> Tải ảnh QR (.png)
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <label className="field-label">Khoá bí mật (Base32 Secret Key)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                readOnly
                className="input mono"
                type={showSecret ? 'text' : 'password'}
                value={entry.secret}
              />
              <button
                className="btn btn-outline"
                onClick={() => setShowSecret((s) => !s)}
                title={showSecret ? 'Ẩn' : 'Hiện'}
              >
                {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <button
                className="btn btn-outline"
                onClick={() => copyText(entry.secret, 'secret')}
              >
                {copiedField === 'secret' ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>

          <div>
            <label className="field-label">Chuỗi URI (otpauth://)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                readOnly
                className="input mono"
                style={{ fontSize: 11.5 }}
                value={showSecret ? uri : 'otpauth://••••••••••••'}
              />
              <button
                className="btn btn-outline"
                onClick={() => copyText(uri, 'uri')}
              >
                {copiedField === 'uri' ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
