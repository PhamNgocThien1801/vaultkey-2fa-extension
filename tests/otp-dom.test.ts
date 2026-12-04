import { describe, expect, it } from 'vitest';
import {
  extractLoginIdentifiersFromContainer,
  extractPageIdentifiers,
  fillOtpTarget,
  findOtpInputTargets,
  hasInvalidOtpError,
} from '../src/content/otp-dom';

describe('DOM OTP Field Detection & Account Extraction', () => {
  it('detects standard single OTP inputs and ignores CVV/ZIP/search/password inputs', () => {
    document.body.innerHTML = `
      <form>
        <input type="search" name="q" placeholder="Search..." />
        <input type="text" name="cvv" placeholder="CVV" maxlength="3" />
        <input type="text" name="postal_code" placeholder="ZIP" maxlength="6" />
        <input type="password" name="password" placeholder="Password" />
        <input type="tel" name="phone" placeholder="Phone number" />
        <label for="totp">Mã xác thực 2FA</label>
        <input id="totp" type="text" autocomplete="one-time-code" inputmode="numeric" maxlength="6" />
      </form>
    `;

    const targets = findOtpInputTargets(document);
    expect(targets).toHaveLength(1);
    expect(targets[0].kind).toBe('single');
    if (targets[0].kind === 'single') {
      expect(targets[0].element.id).toBe('totp');
      expect(fillOtpTarget(targets[0], '482915')).toBe(true);
      expect(targets[0].element.value).toBe('482915');
    }
  });

  it('detects split 6-box OTP inputs and fills each digit box cleanly', () => {
    document.body.innerHTML = `
      <form>
        <h2>Two-factor authentication</h2>
        <div class="otp-boxes">
          <input type="text" maxlength="1" inputmode="numeric" />
          <input type="text" maxlength="1" inputmode="numeric" />
          <input type="text" maxlength="1" inputmode="numeric" />
          <input type="text" maxlength="1" inputmode="numeric" />
          <input type="text" maxlength="1" inputmode="numeric" />
          <input type="text" maxlength="1" inputmode="numeric" />
        </div>
      </form>
    `;

    const targets = findOtpInputTargets(document);
    expect(targets).toHaveLength(1);
    expect(targets[0].kind).toBe('split');
    if (targets[0].kind === 'split') {
      expect(targets[0].elements).toHaveLength(6);
      expect(fillOtpTarget(targets[0], '739104')).toBe(true);
      expect(targets[0].elements.map((e) => e.value).join('')).toBe('739104');
    }
  });

  it('extracts page account identifiers and Step-1 login fields without capturing passwords or OTPs', () => {
    document.body.innerHTML = `
      <main>
        <div data-profile-identifier="work.thien@gmail.com">work.thien@gmail.com</div>
        <span>noreply@service.com</span>
        <p>Enter the code for @thien_dev</p>
      </main>
      <form id="step1">
        <input type="email" name="email" value="login.user@company.vn" />
        <input type="password" name="password" value="SecretPass123" />
        <input type="text" name="otp" value="123456" />
      </form>
    `;

    const pageIds = extractPageIdentifiers(document);
    expect(pageIds).toContain('work.thien@gmail.com');
    expect(pageIds).toContain('thien_dev');
    expect(pageIds).not.toContain('noreply@service.com');

    const step1Ids = extractLoginIdentifiersFromContainer(document.getElementById('step1')!);
    expect(step1Ids).toEqual(['login.user@company.vn']);
  });

  it('detects invalid/expired OTP error banners', () => {
    document.body.innerHTML = `<div role="alert">Invalid verification code, please try again.</div>`;
    expect(hasInvalidOtpError(document)).toBe(true);
  });

  it('captures Vietnamese and password-form login inputs without explicit English names', () => {
    document.body.innerHTML = `
      <form id="vbdlis-login">
        <label for="f1">Tên đăng nhập</label>
        <input id="f1" type="text" name="taiKhoan" value="pnthien_nh" />
        <input type="password" name="matKhau" value="secret123" />
      </form>
      <div id="generic-pw-form">
        <input type="text" value="lamgiau_cr" />
        <input type="password" value="secret456" />
      </div>
    `;

    expect(
      extractLoginIdentifiersFromContainer(document.getElementById('vbdlis-login')!, document)
    ).toEqual(['pnthien_nh']);
    expect(
      extractLoginIdentifiersFromContainer(document.getElementById('generic-pw-form')!, document)
    ).toEqual(['lamgiau_cr']);
  });
});
