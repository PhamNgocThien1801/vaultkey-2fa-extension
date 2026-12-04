import { describe, expect, it } from 'vitest';
import { createVaultEntry } from '../src/core/backup';
import { matchVaultEntries, matchesMaskedIdentifier } from '../src/core/matcher';
import type { VaultEntry } from '../src/core/types';

function makeEntry(
  issuer: string,
  account: string,
  secret: string,
  extra: Partial<VaultEntry> = {}
): VaultEntry {
  const base = createVaultEntry({
    issuer,
    account,
    secret,
    type: 'totp',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    counter: 0,
  });
  return { ...base, ...extra };
}

describe('Smart Multi-Account Matcher', () => {
  const entries: VaultEntry[] = [
    makeEntry('Google', 'personal@gmail.com', 'JBSWY3DPEHPK3PXP'),
    makeEntry('Google', 'work.thien@gmail.com', 'GEZDGNBVGY3TQOJQ'),
    makeEntry('Google', 'finance.admin@gmail.com', 'MFRGGZDFMZTWQ2LK'),
    makeEntry('GitHub', 'thien-oss', 'NBSWY3DPEHPK3PXP', {
      loginAliases: ['oss@thien.dev'],
    }),
    makeEntry('GitHub', 'thien-company', 'OBSWY3DPEHPK3PXP'),
    makeEntry('Shopee', 'shop_hcm_01', 'PBSWY3DPEHPK3PXP'),
    makeEntry('CustomPortal', 'admin_vn', 'QBSWY3DPEHPK3PXP', {
      domains: ['erp.congtyabc.com.vn'],
    }),
  ];

  it('auto-fills immediately when user has multiple Google accounts and Step-1 hint identifies the exact one', () => {
    const now = Date.now();
    const res = matchVaultEntries({
      hostname: 'accounts.google.com',
      url: 'https://accounts.google.com/v3/signin/challenge/totp',
      pageTitle: '2-Step Verification',
      pageIdentifiers: [],
      loginHints: [
        {
          tabId: 1,
          domain: 'google.com',
          hostname: 'accounts.google.com',
          identifier: 'work.thien@gmail.com',
          source: 'submit',
          timestamp: now - 5000,
        },
      ],
      entries,
      now,
    });

    expect(res.decision).toBe('autofill');
    expect(res.bestMatch?.entry.account).toBe('work.thien@gmail.com');
  });

  it('auto-fills when the 2FA page itself shows a masked email matching uniquely', () => {
    expect(matchesMaskedIdentifier('finance.admin@gmail.com', 'fi***n@gmail.com')).toBe(true);
    expect(matchesMaskedIdentifier('personal@gmail.com', 'fi***n@gmail.com')).toBe(false);

    const res = matchVaultEntries({
      hostname: 'accounts.google.com',
      pageIdentifiers: ['fi*****n@gmail.com'],
      entries,
    });

    expect(res.decision).toBe('autofill');
    expect(res.bestMatch?.entry.account).toBe('finance.admin@gmail.com');
  });

  it('matches via loginAliases when username differs from login email', () => {
    const now = Date.now();
    const res = matchVaultEntries({
      hostname: 'github.com',
      loginHints: [
        {
          tabId: 2,
          domain: 'github.com',
          hostname: 'github.com',
          identifier: 'oss@thien.dev',
          source: 'submit',
          timestamp: now - 2000,
        },
      ],
      entries,
      now,
    });

    expect(res.decision).toBe('autofill');
    expect(res.bestMatch?.entry.account).toBe('thien-oss');
  });

  it('returns decision="pick" when multiple accounts share the domain and no identifier distinguishes them', () => {
    const res = matchVaultEntries({
      hostname: 'github.com',
      pageIdentifiers: [],
      loginHints: [],
      entries,
    });

    expect(res.decision).toBe('pick');
    expect(res.candidates).toHaveLength(2);
  });

  it('auto-fills directly when only one account exists for a domain (including multi-level TLD)', () => {
    const res = matchVaultEntries({
      hostname: 'banhang.shopee.vn',
      entries,
    });
    expect(res.decision).toBe('autofill');
    expect(res.bestMatch?.entry.account).toBe('shop_hcm_01');

    const resCustom = matchVaultEntries({
      hostname: 'sso.erp.congtyabc.com.vn',
      entries,
    });
    expect(resCustom.decision).toBe('autofill');
    expect(resCustom.bestMatch?.entry.issuer).toBe('CustomPortal');
  });

  it('matches via URL login_hint query parameter', () => {
    const res = matchVaultEntries({
      hostname: 'accounts.google.com',
      url: 'https://accounts.google.com/signin?login_hint=personal@gmail.com',
      entries,
    });
    expect(res.decision).toBe('autofill');
    expect(res.bestMatch?.entry.account).toBe('personal@gmail.com');
  });

  it('auto-fills among multiple non-email VBDLIS accounts via Step-1 hint, SSO redirect, or 2FA page text', () => {
    const vbdlisEntries: VaultEntry[] = [
      makeEntry('VBDLIS', 'pnthien_nh', 'JBSWY3DPEHPK3PXP', { domains: ['vbdlis.vn'] }),
      makeEntry('VBDLIS', 'lamgiau_cr', 'GEZDGNBVGY3TQOJQ', { domains: ['vbdlis.vn'] }),
      makeEntry('VBDLIS', 'nbtnga_cr', 'MFRGGZDFMZTWQ2LK', { domains: ['vbdlis.vn'] }),
    ];

    const now = Date.now();
    // 1. Same-tab hint even across SSO domain redirect
    const ssoRes = matchVaultEntries({
      hostname: 'auth.vbdlis.vn',
      tabId: 42,
      loginHints: [
        {
          tabId: 42,
          domain: 'khanhhoa.gov.vn',
          hostname: 'portal.khanhhoa.gov.vn',
          identifier: 'pnthien_nh',
          source: 'submit',
          timestamp: now - 4000,
        },
      ],
      entries: vbdlisEntries,
      now,
    });
    expect(ssoRes.decision).toBe('autofill');
    expect(ssoRes.bestMatch?.entry.account).toBe('pnthien_nh');

    // 2. Non-email username present inside visible 2FA page text
    const textRes = matchVaultEntries({
      hostname: 'vbdlis.vn',
      pageText: 'Hệ thống thông tin đất đai - Tài khoản: lamgiau_cr - Xác thực hai bước',
      entries: vbdlisEntries,
      now,
    });
    expect(textRes.decision).toBe('autofill');
    expect(textRes.bestMatch?.entry.account).toBe('lamgiau_cr');

    // 3. Sequential Account 1 -> Account 2 logins within seconds must pick Account 2 cleanly without Account 1 blocking it!
    const seqRes = matchVaultEntries({
      hostname: 'vbdlis.vn',
      tabId: 10,
      loginHints: [
        {
          tabId: 10,
          domain: 'vbdlis.vn',
          hostname: 'vbdlis.vn',
          identifier: 'lamgiau_cr',
          source: 'submit',
          timestamp: now - 1000,
        },
        {
          tabId: 1,
          domain: 'vbdlis.vn',
          hostname: 'vbdlis.vn',
          identifier: 'pnthien_nh',
          source: 'submit',
          timestamp: now - 30000,
        },
      ],
      entries: vbdlisEntries,
      now,
    });
    expect(seqRes.decision).toBe('autofill');
    expect(seqRes.bestMatch?.entry.account).toBe('lamgiau_cr');
  });
});
