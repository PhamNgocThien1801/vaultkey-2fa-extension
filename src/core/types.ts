export type OtpType = 'totp' | 'hotp';
export type OtpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';
export type AutoFillMode = 'auto' | 'ask' | 'off';
export type Language = 'vi' | 'en';
export type ThemeMode = 'system' | 'dark' | 'light';

export interface VaultEntry {
  id: string;
  issuer: string;
  account: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  domains: string[];
  loginAliases: string[];
  tags: string[];
  notes?: string;
  autoFillMode: AutoFillMode;
  autoSubmit?: boolean;
  pinned?: boolean;
  useCount: number;
  lastUsedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ParsedOtpInput {
  issuer: string;
  account: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  domains?: string[];
  loginAliases?: string[];
  tags?: string[];
  notes?: string;
}

export interface VaultSettings {
  language: Language;
  theme: ThemeMode;
  autoFillEnabled: boolean;
  autoDetectAccount: boolean;
  showFloatingPicker: boolean;
  autoLearnDomains: boolean;
  autoSubmitAfterFill: boolean;
  copyOnFill: boolean;
  lockEnabled: boolean;
}

export interface LockMetadata {
  enabled: boolean;
  salt: string; // base64
  verifierCipher: string; // base64 encrypted known payload
  verifierIv: string; // base64
  iterations: number;
}

export interface VaultBackupPayload {
  format: 'vaultkey-backup';
  version: 1;
  exportedAt: string;
  entries: VaultEntry[];
  settings?: Partial<VaultSettings>;
}

export interface EncryptedBackupPayload {
  format: 'vaultkey-encrypted-backup';
  version: 1;
  exportedAt: string;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface LoginHintRecord {
  tabId: number;
  domain: string;
  hostname: string;
  identifier: string;
  source: 'input' | 'submit' | 'click-account' | 'url';
  timestamp: number;
}

export interface MatchCandidate {
  entry: VaultEntry;
  score: number;
  domainScore: number;
  accountScore: number;
  reasons: string[];
}

export type MatchDecision = 'autofill' | 'pick' | 'none';

export interface MatchResult {
  decision: MatchDecision;
  bestMatch: MatchCandidate | null;
  candidates: MatchCandidate[];
  extractedIdentifiers: string[];
  hintIdentifiers: string[];
}

export interface AutofillDiagnostics {
  tabId: number;
  url: string;
  hostname: string;
  domain: string;
  timestamp: number;
  otpFieldsFound: number;
  extractedIdentifiers: string[];
  hintIdentifiers: string[];
  decision: MatchDecision;
  selectedEntryId?: string;
  selectedLabel?: string;
  topCandidates: Array<{
    id: string;
    label: string;
    score: number;
    reasons: string[];
  }>;
  status: string;
}

export const DEFAULT_SETTINGS: VaultSettings = {
  language: 'vi',
  theme: 'dark',
  autoFillEnabled: true,
  autoDetectAccount: true,
  showFloatingPicker: true,
  autoLearnDomains: true,
  autoSubmitAfterFill: false,
  copyOnFill: false,
  lockEnabled: false,
};
