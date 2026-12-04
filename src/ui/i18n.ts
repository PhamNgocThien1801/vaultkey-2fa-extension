import type { Language } from '../core/types';

export const translations = {
  vi: {
    appName: 'VaultKey 2FA',
    searchPlaceholder: 'Tìm dịch vụ, email, domain...',
    scanScreen: 'Quét QR màn hình',
    addAccount: 'Thêm 2FA',
    openDashboard: 'Mở quản lý',
    currentTabMatches: 'Khớp trang hiện tại',
    allAccounts: 'Tất cả tài khoản',
    fillNow: 'Điền',
    copied: 'Đã chép!',
    copyCode: 'Chép mã',
    exportQr: 'Xuất QR',
    edit: 'Sửa',
    delete: 'Xoá',
    pin: 'Ghim',
    unpin: 'Bỏ ghim',
    autoFillOn: 'Tự điền: Bật',
    autoFillOff: 'Tự điền: Tắt',
    emptyTitle: 'Chưa có tài khoản 2FA nào',
    emptyDesc: 'Quét mã QR trên màn hình, tải ảnh QR, hoặc dán chuỗi khoá bí mật để bắt đầu.',
    importImage: 'Nhập ảnh QR',
    importKey: 'Nhập chuỗi khoá',
    lockedTitle: 'VaultKey đang được khoá',
    lockedDesc: 'Nhập mật khẩu để mở khoá kho 2FA của bạn.',
    unlockBtn: 'Mở khoá',
    wrongPassword: 'Mật khẩu không đúng',
    confirmDelete: 'Xoá tài khoản 2FA này?',
  },
  en: {
    appName: 'VaultKey 2FA',
    searchPlaceholder: 'Search service, email, domain...',
    scanScreen: 'Scan Screen QR',
    addAccount: 'Add 2FA',
    openDashboard: 'Dashboard',
    currentTabMatches: 'Matches Current Tab',
    allAccounts: 'All Accounts',
    fillNow: 'Fill',
    copied: 'Copied!',
    copyCode: 'Copy Code',
    exportQr: 'Export QR',
    edit: 'Edit',
    delete: 'Delete',
    pin: 'Pin',
    unpin: 'Unpin',
    autoFillOn: 'Auto-fill: ON',
    autoFillOff: 'Auto-fill: OFF',
    emptyTitle: 'No 2FA accounts yet',
    emptyDesc: 'Scan a QR code on screen, upload a QR image, or paste a secret key to start.',
    importImage: 'Import QR Image',
    importKey: 'Import Key / URI',
    lockedTitle: 'VaultKey is Locked',
    lockedDesc: 'Enter your password to unlock your 2FA vault.',
    unlockBtn: 'Unlock',
    wrongPassword: 'Incorrect password',
    confirmDelete: 'Delete this 2FA entry?',
  },
} as const;

export function t(lang: Language, key: keyof typeof translations.vi): string {
  return translations[lang]?.[key] ?? translations.vi[key];
}

export function getIssuerColor(issuer: string): string {
  const palette = [
    '#10b981',
    '#06b6d4',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#f59e0b',
    '#ef4444',
    '#14b8a6',
  ];
  let hash = 0;
  for (let i = 0; i < issuer.length; i++) {
    hash = (hash * 31 + issuer.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}
