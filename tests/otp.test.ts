import { describe, expect, it } from 'vitest';
import { encodeGoogleMigrationChunks, decodeGoogleMigrationUri } from '../src/core/migration';
import {
  buildOtpAuthUri,
  decodeBase32,
  encodeBase32,
  formatOtpCode,
  generateHotp,
  generateTotp,
  isValidBase32,
  normalizeBase32,
  parseOtpAuthUri,
} from '../src/core/otp';
import { createVaultEntry } from '../src/core/backup';

// RFC 4226 / RFC 6238 ASCII secret "12345678901234567890" in Base32
const RFC_SHA1_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
// RFC 6238 SHA256 (32-byte "12345678901234567890123456789012")
const RFC_SHA256_SECRET = encodeBase32(
  new TextEncoder().encode('12345678901234567890123456789012')
);
// RFC 6238 SHA512 (64-byte "1234567890123456789012345678901234567890123456789012345678901234")
const RFC_SHA512_SECRET = encodeBase32(
  new TextEncoder().encode(
    '1234567890123456789012345678901234567890123456789012345678901234'
  )
);

describe('Base32 & OTP Engine', () => {
  it('normalizes and validates Base32 secrets with spaces/hyphens/lowercase', () => {
    expect(normalizeBase32('jbsw-y3dp ehpk 3pxp===')).toBe('JBSWY3DPEHPK3PXP');
    expect(isValidBase32('jbsw y3dp ehpk 3pxp')).toBe(true);
    expect(isValidBase32('INVALID!@#')).toBe(false);
    expect(isValidBase32('ABC')).toBe(false);
    const bytes = decodeBase32('JBSWY3DPEHPK3PXP');
    expect(Array.from(bytes)).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef]);
    expect(encodeBase32(bytes)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('matches RFC 4226 Appendix D HOTP test vectors', async () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    for (let counter = 0; counter < expected.length; counter++) {
      const code = await generateHotp(RFC_SHA1_SECRET, counter, 6, 'SHA1');
      expect(code).toBe(expected[counter]);
    }
  });

  it('matches RFC 6238 Appendix B TOTP test vectors for SHA1, SHA256, SHA512', async () => {
    const vectors: Array<[number, 'SHA1' | 'SHA256' | 'SHA512', string, string]> = [
      [59, 'SHA1', RFC_SHA1_SECRET, '94287082'],
      [1111111109, 'SHA1', RFC_SHA1_SECRET, '07081804'],
      [1234567890, 'SHA1', RFC_SHA1_SECRET, '89005924'],
      [2000000000, 'SHA1', RFC_SHA1_SECRET, '69279037'],
      [59, 'SHA256', RFC_SHA256_SECRET, '46119246'],
      [1234567890, 'SHA256', RFC_SHA256_SECRET, '91819424'],
      [59, 'SHA512', RFC_SHA512_SECRET, '90693936'],
      [1234567890, 'SHA512', RFC_SHA512_SECRET, '93441116'],
    ];

    for (const [epochSec, algorithm, secret, expected] of vectors) {
      const res = await generateTotp(
        {
          secret,
          digits: 8,
          period: 30,
          algorithm,
          issuer: 'Test',
        },
        epochSec * 1000
      );
      expect(res.code).toBe(expected);
    }
  });

  it('parses and rebuilds otpauth:// URIs accurately', () => {
    const uri =
      'otpauth://totp/GitHub:thien%2Bwork%40gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60';
    const parsed = parseOtpAuthUri(uri);
    expect(parsed.issuer).toBe('GitHub');
    expect(parsed.account).toBe('thien+work@gmail.com');
    expect(parsed.secret).toBe('JBSWY3DPEHPK3PXP');
    expect(parsed.algorithm).toBe('SHA256');
    expect(parsed.digits).toBe(8);
    expect(parsed.period).toBe(60);

    const rebuilt = buildOtpAuthUri({ ...parsed, counter: 0 });
    const reparsed = parseOtpAuthUri(rebuilt);
    expect(reparsed.issuer).toBe('GitHub');
    expect(reparsed.account).toBe('thien+work@gmail.com');
    expect(reparsed.secret).toBe('JBSWY3DPEHPK3PXP');
    expect(reparsed.algorithm).toBe('SHA256');
    expect(reparsed.digits).toBe(8);
    expect(reparsed.period).toBe(60);
  });

  it('formats 6 and 8 digit codes cleanly', () => {
    expect(formatOtpCode('482915')).toBe('482 915');
    expect(formatOtpCode('12345678')).toBe('1234 5678');
  });

  it('encodes and decodes Google Authenticator Migration payloads across chunks', () => {
    const e1 = createVaultEntry(
      parseOtpAuthUri('otpauth://totp/Google:alice@gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=Google')
    );
    const e2 = createVaultEntry(
      parseOtpAuthUri('otpauth://totp/GitHub:dev@company.com?secret=GEZDGNBVGY3TQOJQ&issuer=GitHub&digits=8')
    );
    const e3 = createVaultEntry(
      parseOtpAuthUri('otpauth://hotp/Legacy:admin?secret=MFRGGZDFMZTWQ2LK&issuer=Legacy&counter=7')
    );

    const chunks = encodeGoogleMigrationChunks([e1, e2, e3], 2);
    expect(chunks.length).toBe(2);

    const decoded = chunks.flatMap((u) => decodeGoogleMigrationUri(u));
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toMatchObject({
      issuer: 'Google',
      account: 'alice@gmail.com',
      secret: 'JBSWY3DPEHPK3PXP',
      digits: 6,
      type: 'totp',
    });
    expect(decoded[1]).toMatchObject({
      issuer: 'GitHub',
      account: 'dev@company.com',
      secret: 'GEZDGNBVGY3TQOJQ',
      digits: 8,
    });
    expect(decoded[2]).toMatchObject({
      issuer: 'Legacy',
      account: 'admin',
      secret: 'MFRGGZDFMZTWQ2LK',
      type: 'hotp',
      counter: 7,
    });
  });
});
