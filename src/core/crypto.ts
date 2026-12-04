import type { EncryptedBackupPayload, LockMetadata, VaultEntry } from './types';

const PBKDF2_ITERATIONS = 310000;
const LOCK_VERIFIER_TEXT = 'VAULTKEY_2FA_LOCK_VERIFIED_V1';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function asArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  return copy;
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle;
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: asArrayBufferBytes(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupPayload(
  entries: VaultEntry[],
  password: string
): Promise<EncryptedBackupPayload> {
  if (!password || password.length < 4) {
    throw new Error('Mật khẩu sao lưu phải có ít nhất 4 ký tự');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);

  const plaintext = new TextEncoder().encode(JSON.stringify({ entries }));
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: asArrayBufferBytes(iv) },
    key,
    plaintext
  );

  return {
    format: 'vaultkey-encrypted-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptBackupPayload(
  payload: EncryptedBackupPayload,
  password: string
): Promise<VaultEntry[]> {
  const salt = fromBase64(payload.salt);
  const iv = fromBase64(payload.iv);
  const ciphertext = fromBase64(payload.ciphertext);
  const iterations = payload.iterations || PBKDF2_ITERATIONS;

  const key = await deriveAesKey(password, salt, iterations);
  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asArrayBufferBytes(iv) },
      key,
      asArrayBufferBytes(ciphertext)
    );
  } catch {
    throw new Error('Sai mật khẩu hoặc dữ liệu sao lưu bị hỏng');
  }

  const parsed = JSON.parse(new TextDecoder().decode(decryptedBuf)) as {
    entries?: VaultEntry[];
  };
  if (!Array.isArray(parsed.entries)) {
    throw new Error('Định dạng bản sao lưu không hợp lệ');
  }
  return parsed.entries;
}

export async function createLockMetadata(password: string): Promise<LockMetadata> {
  if (!password || password.length < 4) {
    throw new Error('Mật khẩu khoá phải có ít nhất 4 ký tự');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: asArrayBufferBytes(iv) },
    key,
    new TextEncoder().encode(LOCK_VERIFIER_TEXT)
  );

  return {
    enabled: true,
    salt: toBase64(salt),
    verifierIv: toBase64(iv),
    verifierCipher: toBase64(new Uint8Array(cipherBuf)),
    iterations: PBKDF2_ITERATIONS,
  };
}

export async function verifyLockPassword(
  meta: LockMetadata,
  password: string
): Promise<boolean> {
  try {
    const salt = fromBase64(meta.salt);
    const iv = fromBase64(meta.verifierIv);
    const cipher = fromBase64(meta.verifierCipher);
    const key = await deriveAesKey(password, salt, meta.iterations || PBKDF2_ITERATIONS);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asArrayBufferBytes(iv) },
      key,
      asArrayBufferBytes(cipher)
    );
    return new TextDecoder().decode(plainBuf) === LOCK_VERIFIER_TEXT;
  } catch {
    return false;
  }
}
