import { describe, expect, it } from 'vitest';
import {
  createVaultEntry,
  exportEncryptedBackupJson,
  exportJsonBackup,
  exportOtpAuthText,
  mergeImportedEntries,
  parseAnyImportText,
} from '../src/core/backup';
import { createLockMetadata, verifyLockPassword } from '../src/core/crypto';
import { parseOtpAuthUri } from '../src/core/otp';

describe('Backup, Multi-Format Import, and Crypto', () => {
  it('encrypts and decrypts backups with AES-256-GCM + PBKDF2', async () => {
    const entries = [
      createVaultEntry({
        ...parseOtpAuthUri(
          'otpauth://totp/Google:thien@gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=Google'
        ),
        domains: ['google.com', 'accounts.google.com'],
        loginAliases: ['thien.alias@gmail.com'],
      }),
    ];

    const encryptedStr = await exportEncryptedBackupJson(entries, 'StrongPass!123');

    const promptRes = await parseAnyImportText(encryptedStr);
    expect(promptRes.needsPassword).toBe(true);
    expect(promptRes.entries).toHaveLength(0);

    const wrongRes = await parseAnyImportText(encryptedStr, 'WrongPass');
    expect(wrongRes.errors.length).toBeGreaterThan(0);

    const okRes = await parseAnyImportText(encryptedStr, 'StrongPass!123');
    expect(okRes.entries).toHaveLength(1);
    expect(okRes.entries[0].account).toBe('thien@gmail.com');
    expect(okRes.entries[0].loginAliases).toContain('thien.alias@gmail.com');
  });

  it('creates and verifies optional vault lock password', async () => {
    const meta = await createLockMetadata('MyVaultPin2026');
    expect(await verifyLockPassword(meta, 'MyVaultPin2026')).toBe(true);
    expect(await verifyLockPassword(meta, 'wrong')).toBe(false);
  });

  it('imports otpauth text, VaultKey JSON, 2FAS, Aegis, Bitwarden, and Authenticator JSON', async () => {
    const e1 = createVaultEntry(
      parseOtpAuthUri('otpauth://totp/GitHub:u1?secret=JBSWY3DPEHPK3PXP&issuer=GitHub')
    );
    const plainText = exportOtpAuthText([e1]);
    expect((await parseAnyImportText(plainText)).entries).toHaveLength(1);

    const vkJson = exportJsonBackup([e1]);
    expect((await parseAnyImportText(vkJson)).entries).toHaveLength(1);

    const twoFas = JSON.stringify({
      services: [
        {
          name: 'Cloudflare',
          secret: 'GEZDGNBVGY3TQOJQ',
          otp: { account: 'ops@company.vn', issuer: 'Cloudflare', digits: 6, period: 30 },
        },
      ],
    });
    const res2fas = await parseAnyImportText(twoFas);
    expect(res2fas.sourceFormat).toBe('2FAS Backup');
    expect(res2fas.entries[0].account).toBe('ops@company.vn');

    const aegis = JSON.stringify({
      db: {
        entries: [
          {
            type: 'totp',
            name: 'dev@gitlab.com',
            issuer: 'GitLab',
            info: { secret: 'MFRGGZDFMZTWQ2LK', algo: 'SHA1', digits: 6, period: 30 },
          },
        ],
      },
    });
    const resAegis = await parseAnyImportText(aegis);
    expect(resAegis.sourceFormat).toBe('Aegis Backup');
    expect(resAegis.entries[0].issuer).toBe('GitLab');

    const bitwarden = JSON.stringify({
      items: [
        {
          name: 'Shopee Seller',
          login: {
            username: 'shop_owner',
            totp: 'otpauth://totp/Shopee:shop_owner?secret=JBSWY3DPEHPK3PXP&issuer=Shopee',
            uris: [{ uri: 'https://banhang.shopee.vn/login' }],
          },
        },
      ],
    });
    const resBw = await parseAnyImportText(bitwarden);
    expect(resBw.sourceFormat).toBe('Bitwarden Export');
    expect(resBw.entries[0].domains).toContain('banhang.shopee.vn');
  });

  it('deduplicates and merges domains & aliases on re-import', () => {
    const existing = [
      createVaultEntry({
        issuer: 'GitHub',
        account: 'thien-dev',
        secret: 'JBSWY3DPEHPK3PXP',
        type: 'totp',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        counter: 0,
        domains: ['github.com'],
        loginAliases: [],
      }),
    ];

    const incoming = [
      {
        issuer: 'GitHub',
        account: 'thien-dev',
        secret: 'jbsw y3dp ehpk 3pxp',
        type: 'totp' as const,
        algorithm: 'SHA1' as const,
        digits: 6,
        period: 30,
        counter: 0,
        domains: ['enterprise.github.com'],
        loginAliases: ['thien@company.com'],
      },
    ];

    const res = mergeImportedEntries(existing, incoming);
    expect(res.addedCount).toBe(0);
    expect(res.updatedCount).toBe(1);
    expect(res.merged).toHaveLength(1);
    expect(res.merged[0].domains).toContain('github.com');
    expect(res.merged[0].domains).toContain('enterprise.github.com');
    expect(res.merged[0].loginAliases).toContain('thien@company.com');
  });
});
