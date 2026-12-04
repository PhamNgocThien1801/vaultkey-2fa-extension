import type { OtpAlgorithm, OtpType, ParsedOtpInput, VaultEntry } from './types';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEAM_CHARS = '23456789BCDFGHJKMNPQRTVWXY';

export function normalizeBase32(input: string): string {
  return input
    .trim()
    .replace(/[\s\-_]+/g, '')
    .replace(/=+$/g, '')
    .toUpperCase();
}

export function isValidBase32(input: string): boolean {
  const cleaned = normalizeBase32(input);
  if (cleaned.length < 8) return false;
  if (!/^[A-Z2-7]+$/.test(cleaned)) return false;
  // Valid unpadded base32 lengths mod 8 cannot be 1, 3, or 6
  const rem = cleaned.length % 8;
  if (rem === 1 || rem === 3 || rem === 6) return false;
  return decodeBase32(cleaned).length >= 5;
}

export function decodeBase32(input: string): Uint8Array {
  const cleaned = normalizeBase32(input);
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: "${cleaned[i]}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(output);
}

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let result = '';

  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32_ALPHABET[(value >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    result += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return result;
}

function getWebCryptoHash(algorithm: OtpAlgorithm): 'SHA-1' | 'SHA-256' | 'SHA-512' {
  switch (algorithm) {
    case 'SHA256':
      return 'SHA-256';
    case 'SHA512':
      return 'SHA-512';
    case 'SHA1':
    default:
      return 'SHA-1';
  }
}

export async function generateHotp(
  secret: string,
  counter: number,
  digits = 6,
  algorithm: OtpAlgorithm = 'SHA1',
  isSteam = false
): Promise<string> {
  const keyBytes = decodeBase32(secret);
  if (keyBytes.length === 0) {
    throw new Error('Empty Base32 secret');
  }

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable');
  }

  // Copy to standard ArrayBuffer for strict TS BufferSource compatibility
  const rawKey = new Uint8Array(keyBytes.length);
  rawKey.set(keyBytes);

  const cryptoKey = await subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: { name: getWebCryptoHash(algorithm) } },
    false,
    ['sign']
  );

  const signature = new Uint8Array(await subtle.sign('HMAC', cryptoKey, counterBuf));
  const offset = signature[signature.length - 1] & 0x0f;
  let binCode =
    ((signature[offset] & 0x7f) << 24) |
    ((signature[offset + 1] & 0xff) << 16) |
    ((signature[offset + 2] & 0xff) << 8) |
    (signature[offset + 3] & 0xff);

  if (isSteam) {
    let steamCode = '';
    for (let i = 0; i < 5; i++) {
      steamCode += STEAM_CHARS[binCode % STEAM_CHARS.length];
      binCode = Math.floor(binCode / STEAM_CHARS.length);
    }
    return steamCode;
  }

  const safeDigits = Math.min(Math.max(digits, 4), 10);
  const mod = 10 ** safeDigits;
  return String(binCode % mod).padStart(safeDigits, '0');
}

export interface GeneratedOtp {
  code: string;
  remainingSeconds: number;
  period: number;
  step: number;
}

export async function generateTotp(
  entry: Pick<VaultEntry, 'secret' | 'digits' | 'period' | 'algorithm' | 'issuer'>,
  timestampMs = Date.now()
): Promise<GeneratedOtp> {
  const period = entry.period > 0 ? entry.period : 30;
  const epochSec = Math.floor(timestampMs / 1000);
  const step = Math.floor(epochSec / period);
  const remainingSeconds = period - (epochSec % period);
  const isSteam = entry.issuer.trim().toLowerCase() === 'steam' && entry.digits === 5;
  const code = await generateHotp(
    entry.secret,
    step,
    entry.digits || 6,
    entry.algorithm || 'SHA1',
    isSteam
  );
  return { code, remainingSeconds, period, step };
}

export async function generateOtp(
  entry: VaultEntry,
  timestampMs = Date.now()
): Promise<GeneratedOtp> {
  if (entry.type === 'hotp') {
    const code = await generateHotp(
      entry.secret,
      entry.counter || 0,
      entry.digits || 6,
      entry.algorithm || 'SHA1',
      false
    );
    return {
      code,
      remainingSeconds: 0,
      period: 0,
      step: entry.counter || 0,
    };
  }
  return generateTotp(entry, timestampMs);
}

export function formatOtpCode(code: string): string {
  if (/^\d{6}$/.test(code)) {
    return `${code.slice(0, 3)} ${code.slice(3)}`;
  }
  if (/^\d{8}$/.test(code)) {
    return `${code.slice(0, 4)} ${code.slice(4)}`;
  }
  return code;
}

export function parseOtpAuthUri(rawUri: string): ParsedOtpInput {
  const trimmed = rawUri.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('URI otpauth không hợp lệ');
  }

  if (url.protocol !== 'otpauth:') {
    throw new Error('Không phải giao thức otpauth://');
  }

  const otpType = (url.hostname || url.host).toLowerCase();
  if (otpType !== 'totp' && otpType !== 'hotp') {
    throw new Error(`Loại OTP không được hỗ trợ: ${otpType}`);
  }

  const rawLabel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  let labelIssuer = '';
  let account = rawLabel;

  const colonIdx = rawLabel.indexOf(':');
  if (colonIdx !== -1) {
    labelIssuer = rawLabel.slice(0, colonIdx).trim();
    account = rawLabel.slice(colonIdx + 1).trim();
  }

  const params = url.searchParams;
  const secretRaw = params.get('secret') || '';
  const secret = normalizeBase32(secretRaw);
  if (!isValidBase32(secret)) {
    throw new Error('Khoá bí mật Base32 không hợp lệ hoặc quá ngắn');
  }

  const paramIssuer = (params.get('issuer') || '').trim();
  const issuer = paramIssuer || labelIssuer || inferIssuerFromAccount(account) || 'Unknown';
  const finalAccount = account || issuer;

  const algoParam = (params.get('algorithm') || 'SHA1').toUpperCase();
  const algorithm: OtpAlgorithm =
    algoParam === 'SHA256' || algoParam === 'SHA512' ? algoParam : 'SHA1';

  const digitsNum = Number(params.get('digits') || (issuer.toLowerCase() === 'steam' ? 5 : 6));
  const digits = Number.isFinite(digitsNum) && digitsNum >= 5 && digitsNum <= 10 ? digitsNum : 6;

  const periodNum = Number(params.get('period') || 30);
  const period = Number.isFinite(periodNum) && periodNum >= 5 && periodNum <= 300 ? periodNum : 30;

  const counterNum = Number(params.get('counter') || 0);
  const counter = Number.isFinite(counterNum) && counterNum >= 0 ? Math.floor(counterNum) : 0;

  // Support optional custom extension parameters when transferring between VaultKey instances
  const domainsParam = params.get('domains');
  const aliasesParam = params.get('aliases');

  return {
    issuer,
    account: finalAccount,
    secret,
    type: otpType as OtpType,
    algorithm,
    digits,
    period,
    counter,
    domains: domainsParam
      ? domainsParam
          .split(',')
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean)
      : undefined,
    loginAliases: aliasesParam
      ? aliasesParam
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      : undefined,
  };
}

export function buildOtpAuthUri(
  entry: Pick<
    VaultEntry,
    'issuer' | 'account' | 'secret' | 'type' | 'algorithm' | 'digits' | 'period' | 'counter'
  >
): string {
  const issuer = entry.issuer.trim();
  const account = entry.account.trim();
  const label = issuer && account && account !== issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    : encodeURIComponent(account || issuer || 'Account');

  const params = new URLSearchParams();
  params.set('secret', normalizeBase32(entry.secret));
  if (issuer) {
    params.set('issuer', issuer);
  }
  if (entry.algorithm && entry.algorithm !== 'SHA1') {
    params.set('algorithm', entry.algorithm);
  }
  if (entry.digits && entry.digits !== 6) {
    params.set('digits', String(entry.digits));
  }
  if (entry.type === 'hotp') {
    params.set('counter', String(entry.counter || 0));
  } else if (entry.period && entry.period !== 30) {
    params.set('period', String(entry.period));
  }

  return `otpauth://${entry.type}/${label}?${params.toString()}`;
}

function inferIssuerFromAccount(account: string): string {
  const atIdx = account.indexOf('@');
  if (atIdx !== -1) {
    const domain = account.slice(atIdx + 1).toLowerCase();
    if (domain.includes('gmail.com') || domain.includes('googlemail.com')) return 'Google';
    if (domain.includes('outlook.') || domain.includes('hotmail.') || domain.includes('live.'))
      return 'Microsoft';
  }
  return '';
}
