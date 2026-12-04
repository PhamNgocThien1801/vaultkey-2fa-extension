import { decodeBase32, encodeBase32 } from './otp';
import type { OtpAlgorithm, OtpType, ParsedOtpInput, VaultEntry } from './types';

function readVarint(buf: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) {
      return { value: result, next: pos };
    }
    shift += 7;
    if (shift > 56) {
      throw new Error('Protobuf varint overflow');
    }
  }
  throw new Error('Unexpected end of protobuf varint');
}

function writeVarint(value: number): number[] {
  const out: number[] = [];
  let v = Math.floor(value);
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v & 0x7f);
  return out;
}

function writeLengthDelimited(fieldNumber: number, bytes: Uint8Array): number[] {
  return [...writeVarint((fieldNumber << 3) | 2), ...writeVarint(bytes.length), ...bytes];
}

function writeVarintField(fieldNumber: number, value: number): number[] {
  return [...writeVarint((fieldNumber << 3) | 0), ...writeVarint(value)];
}

function base64ToBytes(b64: string): Uint8Array {
  // Handle standard base64, URL-safe base64, and missing padding
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function mapMigrationAlgo(algo: number): OtpAlgorithm {
  switch (algo) {
    case 2:
      return 'SHA256';
    case 3:
      return 'SHA512';
    case 1:
    default:
      return 'SHA1';
  }
}

function toMigrationAlgo(algo: OtpAlgorithm): number {
  switch (algo) {
    case 'SHA256':
      return 2;
    case 'SHA512':
      return 3;
    case 'SHA1':
    default:
      return 1;
  }
}

function parseOtpParameters(buf: Uint8Array): ParsedOtpInput | null {
  const decoder = new TextDecoder();
  let pos = 0;
  let secretBytes: Uint8Array | null = null;
  let name = '';
  let issuer = '';
  let algorithm: OtpAlgorithm = 'SHA1';
  let digits = 6;
  let type: OtpType = 'totp';
  let counter = 0;

  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (wireType === 2) {
      const len = readVarint(buf, pos);
      pos = len.next;
      const slice = buf.slice(pos, pos + len.value);
      pos += len.value;

      if (fieldNumber === 1) {
        secretBytes = slice;
      } else if (fieldNumber === 2) {
        name = decoder.decode(slice);
      } else if (fieldNumber === 3) {
        issuer = decoder.decode(slice);
      }
    } else if (wireType === 0) {
      const val = readVarint(buf, pos);
      pos = val.next;

      if (fieldNumber === 4) {
        algorithm = mapMigrationAlgo(val.value);
      } else if (fieldNumber === 5) {
        digits = val.value === 2 ? 8 : 6;
      } else if (fieldNumber === 6) {
        type = val.value === 1 ? 'hotp' : 'totp';
      } else if (fieldNumber === 7) {
        counter = val.value;
      }
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
  }

  if (!secretBytes || secretBytes.length === 0) {
    return null;
  }

  let finalIssuer = issuer.trim();
  let finalAccount = name.trim();
  const colonIdx = finalAccount.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = finalAccount.slice(0, colonIdx).trim();
    const rest = finalAccount.slice(colonIdx + 1).trim();
    if (!finalIssuer) {
      finalIssuer = prefix;
    }
    finalAccount = rest || finalAccount;
  }

  return {
    issuer: finalIssuer || 'Imported',
    account: finalAccount || finalIssuer || 'Account',
    secret: encodeBase32(secretBytes),
    type,
    algorithm,
    digits,
    period: 30,
    counter,
  };
}

export function decodeGoogleMigrationUri(rawUri: string): ParsedOtpInput[] {
  const trimmed = rawUri.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('URI otpauth-migration không hợp lệ');
  }
  if (url.protocol !== 'otpauth-migration:') {
    throw new Error('Không phải giao thức otpauth-migration://');
  }

  const dataParam = url.searchParams.get('data');
  if (!dataParam) {
    throw new Error('Thiếu tham số data trong otpauth-migration');
  }

  const payloadBytes = base64ToBytes(dataParam);
  const results: ParsedOtpInput[] = [];
  let pos = 0;

  while (pos < payloadBytes.length) {
    const tag = readVarint(payloadBytes, pos);
    pos = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (wireType === 2) {
      const len = readVarint(payloadBytes, pos);
      pos = len.next;
      const slice = payloadBytes.slice(pos, pos + len.value);
      pos += len.value;
      if (fieldNumber === 1) {
        const parsed = parseOtpParameters(slice);
        if (parsed) results.push(parsed);
      }
    } else if (wireType === 0) {
      const val = readVarint(payloadBytes, pos);
      pos = val.next;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
  }

  if (results.length === 0) {
    throw new Error('Không tìm thấy tài khoản OTP nào trong mã Google Migration');
  }
  return results;
}

function encodeOtpParameters(entry: VaultEntry): Uint8Array {
  const encoder = new TextEncoder();
  const out: number[] = [];

  const secretBytes = decodeBase32(entry.secret);
  out.push(...writeLengthDelimited(1, secretBytes));

  const fullName =
    entry.issuer && entry.account && entry.account !== entry.issuer
      ? `${entry.issuer}:${entry.account}`
      : entry.account || entry.issuer;

  if (fullName) {
    out.push(...writeLengthDelimited(2, encoder.encode(fullName)));
  }
  if (entry.issuer) {
    out.push(...writeLengthDelimited(3, encoder.encode(entry.issuer)));
  }
  out.push(...writeVarintField(4, toMigrationAlgo(entry.algorithm)));
  out.push(...writeVarintField(5, entry.digits === 8 ? 2 : 1));
  out.push(...writeVarintField(6, entry.type === 'hotp' ? 1 : 2));
  if (entry.type === 'hotp' && entry.counter > 0) {
    out.push(...writeVarintField(7, entry.counter));
  }

  return new Uint8Array(out);
}

export function encodeGoogleMigrationChunks(
  entries: VaultEntry[],
  chunkSize = 10
): string[] {
  if (entries.length === 0) return [];
  const safeChunkSize = Math.max(1, Math.min(chunkSize, 20));
  const totalBatches = Math.ceil(entries.length / safeChunkSize);
  const batchId = Math.floor(Math.random() * 0x7fffffff);
  const uris: string[] = [];

  for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
    const slice = entries.slice(batchIdx * safeChunkSize, (batchIdx + 1) * safeChunkSize);
    const payload: number[] = [];
    for (const entry of slice) {
      payload.push(...writeLengthDelimited(1, encodeOtpParameters(entry)));
    }
    payload.push(...writeVarintField(2, 1)); // version = 1
    payload.push(...writeVarintField(3, totalBatches));
    payload.push(...writeVarintField(4, batchIdx));
    payload.push(...writeVarintField(5, batchId));

    const b64 = bytesToBase64(new Uint8Array(payload));
    uris.push(`otpauth-migration://offline?data=${encodeURIComponent(b64)}`);
  }

  return uris;
}

export function encodeGoogleMigrationUri(entries: VaultEntry[]): string {
  const chunks = encodeGoogleMigrationChunks(entries, Math.max(entries.length, 1));
  return chunks[0] || '';
}
