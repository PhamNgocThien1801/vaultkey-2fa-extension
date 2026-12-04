import { decryptBackupPayload, encryptBackupPayload } from './crypto';
import { inferDomainsForIssuer } from './domain-map';
import { decodeGoogleMigrationUri } from './migration';
import { buildOtpAuthUri, isValidBase32, normalizeBase32, parseOtpAuthUri } from './otp';
import type {
  EncryptedBackupPayload,
  OtpAlgorithm,
  OtpType,
  ParsedOtpInput,
  VaultBackupPayload,
  VaultEntry,
  VaultSettings,
} from './types';

function makeId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `vk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createVaultEntry(parsed: ParsedOtpInput, now = Date.now()): VaultEntry {
  const issuer = parsed.issuer.trim() || 'Unknown';
  const account = parsed.account.trim() || issuer;
  const secret = normalizeBase32(parsed.secret);
  const inferred = inferDomainsForIssuer(issuer, account);
  const domains = Array.from(
    new Set([
      ...(parsed.domains || []).map((d) => d.trim().toLowerCase()).filter(Boolean),
      ...inferred,
    ])
  );
  const loginAliases = Array.from(
    new Set((parsed.loginAliases || []).map((a) => a.trim()).filter(Boolean))
  );

  return {
    id: makeId(),
    issuer,
    account,
    secret,
    type: parsed.type || 'totp',
    algorithm: parsed.algorithm || 'SHA1',
    digits: parsed.digits || 6,
    period: parsed.period || 30,
    counter: parsed.counter || 0,
    domains,
    loginAliases,
    tags: parsed.tags || [],
    notes: parsed.notes,
    autoFillMode: 'auto',
    useCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export interface ParseImportResult {
  entries: ParsedOtpInput[];
  needsPassword?: boolean;
  sourceFormat: string;
  errors: string[];
}

function normalizeAlgo(raw: unknown): OtpAlgorithm {
  const s = String(raw || 'SHA1').toUpperCase();
  if (s === 'SHA256' || s === 'SHA-256') return 'SHA256';
  if (s === 'SHA512' || s === 'SHA-512') return 'SHA512';
  return 'SHA1';
}

function normalizeType(raw: unknown): OtpType {
  return String(raw || 'totp').toLowerCase() === 'hotp' ? 'hotp' : 'totp';
}

function parseJsonImportObject(obj: unknown): { entries: ParsedOtpInput[]; sourceFormat: string } | null {
  if (!obj || typeof obj !== 'object') return null;

  // 1. VaultKey backup
  const record = obj as Record<string, unknown>;
  if (record.format === 'vaultkey-backup' && Array.isArray(record.entries)) {
    const entries: ParsedOtpInput[] = [];
    for (const item of record.entries) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const secret = normalizeBase32(String(e.secret || ''));
      if (!isValidBase32(secret)) continue;
      entries.push({
        issuer: String(e.issuer || 'Unknown'),
        account: String(e.account || 'Account'),
        secret,
        type: normalizeType(e.type),
        algorithm: normalizeAlgo(e.algorithm),
        digits: Number(e.digits) || 6,
        period: Number(e.period) || 30,
        counter: Number(e.counter) || 0,
        domains: Array.isArray(e.domains) ? e.domains.map(String) : undefined,
        loginAliases: Array.isArray(e.loginAliases) ? e.loginAliases.map(String) : undefined,
        tags: Array.isArray(e.tags) ? e.tags.map(String) : undefined,
        notes: typeof e.notes === 'string' ? e.notes : undefined,
      });
    }
    return { entries, sourceFormat: 'VaultKey JSON' };
  }

  // 2. 2FAS export ({ services: [...] })
  if (Array.isArray(record.services)) {
    const entries: ParsedOtpInput[] = [];
    for (const s of record.services) {
      if (!s || typeof s !== 'object') continue;
      const svc = s as Record<string, unknown>;
      const otp = (svc.otp && typeof svc.otp === 'object' ? svc.otp : {}) as Record<string, unknown>;
      const secret = normalizeBase32(String(svc.secret || otp.secret || ''));
      if (!isValidBase32(secret)) continue;
      entries.push({
        issuer: String(otp.issuer || svc.name || '2FAS'),
        account: String(otp.account || otp.label || svc.name || 'Account'),
        secret,
        type: normalizeType(otp.tokenType || 'totp'),
        algorithm: normalizeAlgo(otp.algorithm),
        digits: Number(otp.digits) || 6,
        period: Number(otp.period) || 30,
        counter: Number(otp.counter) || 0,
      });
    }
    if (entries.length > 0) return { entries, sourceFormat: '2FAS Backup' };
  }

  // 3. Aegis JSON ({ db: { entries: [...] } })
  const db = record.db as Record<string, unknown> | undefined;
  if (db && Array.isArray(db.entries)) {
    const entries: ParsedOtpInput[] = [];
    for (const item of db.entries) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const info = (e.info && typeof e.info === 'object' ? e.info : {}) as Record<string, unknown>;
      const secret = normalizeBase32(String(info.secret || ''));
      if (!isValidBase32(secret)) continue;
      entries.push({
        issuer: String(e.issuer || e.name || 'Aegis'),
        account: String(e.name || e.issuer || 'Account'),
        secret,
        type: normalizeType(e.type),
        algorithm: normalizeAlgo(info.algo),
        digits: Number(info.digits) || 6,
        period: Number(info.period) || 30,
        counter: Number(info.counter) || 0,
      });
    }
    if (entries.length > 0) return { entries, sourceFormat: 'Aegis Backup' };
  }

  // 4. Bitwarden JSON ({ items: [...] })
  if (Array.isArray(record.items)) {
    const entries: ParsedOtpInput[] = [];
    for (const item of record.items) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Record<string, unknown>;
      const login = it.login as Record<string, unknown> | undefined;
      const totp = login?.totp;
      if (typeof totp !== 'string' || !totp.trim()) continue;
      const uris = Array.isArray(login?.uris)
        ? (login.uris as Array<{ uri?: string }>)
            .map((u) => {
              try {
                return u.uri ? new URL(u.uri).hostname.toLowerCase() : '';
              } catch {
                return '';
              }
            })
            .filter(Boolean)
        : [];
      if (totp.trim().startsWith('otpauth://')) {
        try {
          const parsed = parseOtpAuthUri(totp);
          if (uris.length > 0) parsed.domains = uris;
          entries.push(parsed);
        } catch {
          // ignore malformed entry
        }
      } else if (isValidBase32(totp)) {
        entries.push({
          issuer: String(it.name || 'Bitwarden'),
          account: String(login?.username || it.name || 'Account'),
          secret: normalizeBase32(totp),
          type: 'totp',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
          counter: 0,
          domains: uris,
        });
      }
    }
    if (entries.length > 0) return { entries, sourceFormat: 'Bitwarden Export' };
  }

  // 5. Generic array or Authenticator Chrome extension dictionary backup
  const values: unknown[] = Array.isArray(obj) ? obj : Object.values(record);
  const genericEntries: ParsedOtpInput[] = [];
  for (const val of values) {
    if (!val || typeof val !== 'object') continue;
    const item = val as Record<string, unknown>;
    if (typeof item.secret !== 'string') continue;
    const secret = normalizeBase32(item.secret);
    if (!isValidBase32(secret)) continue;
    genericEntries.push({
      issuer: String(item.issuer || 'Imported'),
      account: String(item.account || item.label || item.issuer || 'Account'),
      secret,
      type: normalizeType(item.type),
      algorithm: normalizeAlgo(item.algorithm),
      digits: Number(item.digits) || 6,
      period: Number(item.period) || 30,
      counter: Number(item.counter) || 0,
      domains: Array.isArray(item.domains) ? item.domains.map(String) : undefined,
      loginAliases: Array.isArray(item.loginAliases) ? item.loginAliases.map(String) : undefined,
    });
  }
  if (genericEntries.length > 0) {
    return { entries: genericEntries, sourceFormat: 'Authenticator JSON' };
  }

  return null;
}

export async function parseAnyImportText(
  rawText: string,
  password?: string
): Promise<ParseImportResult> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { entries: [], sourceFormat: 'empty', errors: ['Nội dung trống'] };
  }

  // Try JSON formats first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (
        json &&
        typeof json === 'object' &&
        (json as Record<string, unknown>).format === 'vaultkey-encrypted-backup'
      ) {
        if (!password) {
          return {
            entries: [],
            needsPassword: true,
            sourceFormat: 'VaultKey Encrypted Backup',
            errors: [],
          };
        }
        const decrypted = await decryptBackupPayload(
          json as EncryptedBackupPayload,
          password
        );
        return {
          entries: decrypted.map((e) => ({
            issuer: e.issuer,
            account: e.account,
            secret: e.secret,
            type: e.type,
            algorithm: e.algorithm,
            digits: e.digits,
            period: e.period,
            counter: e.counter,
            domains: e.domains,
            loginAliases: e.loginAliases,
            tags: e.tags,
            notes: e.notes,
          })),
          sourceFormat: 'VaultKey Encrypted Backup',
          errors: [],
        };
      }

      const parsedJson = parseJsonImportObject(json);
      if (parsedJson) {
        return {
          entries: parsedJson.entries,
          sourceFormat: parsedJson.sourceFormat,
          errors: [],
        };
      }
    } catch (err) {
      if (password !== undefined) {
        return {
          entries: [],
          sourceFormat: 'VaultKey Encrypted Backup',
          errors: [err instanceof Error ? err.message : String(err)],
        };
      }
      // Fall through to line/URI parsing if not valid JSON
    }
  }

  // Line-by-line / multi-URI parsing
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: ParsedOtpInput[] = [];
  const errors: string[] = [];
  let hasMigration = false;
  let hasOtpAuth = false;

  for (const line of lines) {
    if (line.startsWith('otpauth-migration://')) {
      hasMigration = true;
      try {
        entries.push(...decodeGoogleMigrationUri(line));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    } else if (line.startsWith('otpauth://')) {
      hasOtpAuth = true;
      try {
        entries.push(parseOtpAuthUri(line));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    } else if (lines.length === 1 && isValidBase32(line)) {
      entries.push({
        issuer: 'Manual Key',
        account: 'Account',
        secret: normalizeBase32(line),
        type: 'totp',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        counter: 0,
      });
      return {
        entries,
        sourceFormat: 'Raw Base32 Secret',
        errors: [],
      };
    } else {
      // Check for "Issuer | Account | SECRET" or CSV-like format: Issuer,Account,SECRET
      const sepMatch = line.match(/^([^|,;\t]+)[|,;\t]+([^|,;\t]+)[|,;\t]+([A-Za-z2-7\s\-=]{8,})$/);
      if (sepMatch && isValidBase32(sepMatch[3])) {
        entries.push({
          issuer: sepMatch[1].trim(),
          account: sepMatch[2].trim(),
          secret: normalizeBase32(sepMatch[3]),
          type: 'totp',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
          counter: 0,
        });
      } else {
        errors.push(`Không thể nhận diện dòng: ${line.slice(0, 48)}`);
      }
    }
  }

  const sourceFormat = hasMigration
    ? 'Google Migration'
    : hasOtpAuth
      ? 'otpauth:// URI'
      : 'Text List';

  return { entries, sourceFormat, errors };
}

export function mergeImportedEntries(
  existing: VaultEntry[],
  incoming: ParsedOtpInput[],
  now = Date.now()
): { merged: VaultEntry[]; addedCount: number; updatedCount: number; addedEntries: VaultEntry[] } {
  const next = existing.map((e) => ({ ...e }));
  const addedEntries: VaultEntry[] = [];
  let updatedCount = 0;

  for (const item of incoming) {
    const normSecret = normalizeBase32(item.secret);
    const normIssuer = item.issuer.trim().toLowerCase();
    const normAccount = item.account.trim().toLowerCase();

    const existingIdx = next.findIndex(
      (e) =>
        normalizeBase32(e.secret) === normSecret &&
        (e.account.trim().toLowerCase() === normAccount ||
          e.issuer.trim().toLowerCase() === normIssuer)
    );

    if (existingIdx !== -1) {
      const target = next[existingIdx];
      const mergedDomains = Array.from(
        new Set([
          ...target.domains,
          ...(item.domains || []).map((d) => d.trim().toLowerCase()).filter(Boolean),
          ...inferDomainsForIssuer(item.issuer, item.account),
        ])
      );
      const mergedAliases = Array.from(
        new Set([
          ...target.loginAliases,
          ...(item.loginAliases || []).map((a) => a.trim()).filter(Boolean),
        ])
      );
      next[existingIdx] = {
        ...target,
        domains: mergedDomains,
        loginAliases: mergedAliases,
        updatedAt: now,
      };
      updatedCount++;
    } else {
      const created = createVaultEntry(item, now);
      next.push(created);
      addedEntries.push(created);
    }
  }

  return {
    merged: next,
    addedCount: addedEntries.length,
    updatedCount,
    addedEntries,
  };
}

export function exportOtpAuthText(entries: VaultEntry[]): string {
  return entries.map((entry) => buildOtpAuthUri(entry)).join('\n');
}

export function exportJsonBackup(
  entries: VaultEntry[],
  settings?: Partial<VaultSettings>
): string {
  const payload: VaultBackupPayload = {
    format: 'vaultkey-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export async function exportEncryptedBackupJson(
  entries: VaultEntry[],
  password: string
): Promise<string> {
  const payload = await encryptBackupPayload(entries, password);
  return JSON.stringify(payload, null, 2);
}
