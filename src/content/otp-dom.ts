export type OtpTarget =
  | {
      kind: 'single';
      element: HTMLInputElement;
      expectedLength: number;
      score: number;
    }
  | {
      kind: 'split';
      elements: HTMLInputElement[];
      expectedLength: number;
      score: number;
    };

const POSITIVE_OTP_RE =
  /(?:one[-_\s]?time[-_\s]?code|\botp\b|\btotp\b|\bmfa\b|\b2fa\b|\btwo[-_\s]?factor\b|\btwo[-_\s]?step\b|authenticator|auth[-_\s]?code|verification[-_\s]?code|security[-_\s]?code|passcode|pin[-_\s]?code|token|mã\s*xác\s*thực|mã\s*xác\s*minh|mã\s*otp|mã\s*2fa|mã\s*bảo\s*mật|xác\s*thực\s*2\s*bước)/i;

const STRONG_FIELD_RE =
  /(?:one[-_\s]?time[-_\s]?code|\botp\b|\btotp\b|\b2fa\b|\bmfa\b|totpPin|authCode|otpCode|verificationCode|twoFactorCode|securityCode)/i;

const NEGATIVE_FIELD_RE =
  /(?:cvv|cvc|csc|cc-csc|card[-_\s]?number|cc-number|zip|postal|postcode|captcha|search|query|coupon|promo|voucher|referral|discount|amount|price|quantity|birthday|birth|year|month|day|password|passwd|mật\s*khẩu)/i;

const EMAIL_RE = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/g;
const MASKED_EMAIL_RE =
  /\b[a-zA-Z0-9._%+\-*•·]{1,20}[*•·]{2,}[a-zA-Z0-9._%+\-*•·]*@[a-zA-Z0-9.\-*•·]+\.[a-zA-Z]{2,}\b/g;
const HANDLE_RE = /(?:^|\s)@([a-zA-Z0-9_.-]{3,32})\b/g;

export function collectAllInputs(root: Document | ShadowRoot): HTMLInputElement[] {
  const inputs: HTMLInputElement[] = [];
  const walk = (node: ParentNode) => {
    const els = node.querySelectorAll('input');
    for (let i = 0; i < els.length; i++) {
      inputs.push(els[i]);
    }
    const all = node.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = all[i].shadowRoot;
      if (sr) walk(sr);
    }
  };
  walk(root);
  return inputs;
}

export function isInputInteractive(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly) return false;
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (
    type === 'hidden' ||
    type === 'submit' ||
    type === 'button' ||
    type === 'checkbox' ||
    type === 'radio' ||
    type === 'file' ||
    type === 'image' ||
    type === 'reset' ||
    type === 'search' ||
    type === 'email' ||
    type === 'url'
  ) {
    return false;
  }

  const style = globalThis.getComputedStyle ? globalThis.getComputedStyle(el) : null;
  if (style) {
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    // Allow opacity: 0 ONLY when autocomplete="one-time-code" (used by headless OTP overlays like shadcn input-otp)
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (parseFloat(style.opacity || '1') === 0 && ac !== 'one-time-code') {
      return false;
    }
  }

  // In real browser check bounding box; in jsdom getBoundingClientRect returns all zeros
  if (typeof el.getBoundingClientRect === 'function' && navigator.userAgent !== 'jsdom') {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      // jsdom or unmounted/collapsed element
      if (!navigator.userAgent.toLowerCase().includes('jsdom')) {
        return false;
      }
    }
  }
  return true;
}

function getLabelText(el: HTMLInputElement, doc: Document): string {
  const parts: string[] = [];
  if (el.id) {
    try {
      const labels = doc.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`);
      labels.forEach((l) => parts.push(l.textContent || ''));
    } catch {
      // ignore selector escape edge cases
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    parts.push(wrappingLabel.textContent || '');
  }
  const ariaLabelledBy = el.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    for (const id of ariaLabelledBy.split(/\s+/)) {
      const target = doc.getElementById(id);
      if (target) parts.push(target.textContent || '');
    }
  }
  return parts.join(' ').trim();
}

function getNearbyFormContextText(el: HTMLInputElement): string {
  const form = el.closest('form') || el.closest('[role="dialog"]') || el.parentElement?.parentElement;
  if (!form) return '';
  const headings = form.querySelectorAll('h1, h2, h3, h4, p, legend, [role="heading"]');
  const chunks: string[] = [];
  headings.forEach((h) => {
    const t = (h.textContent || '').trim();
    if (t && t.length <= 220) chunks.push(t);
  });
  return chunks.slice(0, 6).join(' ');
}

function isSplitBoxCandidate(el: HTMLInputElement): boolean {
  if (!isInputInteractive(el)) return false;
  const maxLen = el.maxLength;
  const sizeAttr = Number(el.getAttribute('size') || '0');
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (type === 'password') {
    // Allow password-masked split PIN/OTP only if explicitly OTP/PIN context
    const meta = `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''}`;
    if (NEGATIVE_FIELD_RE.test(meta) && !STRONG_FIELD_RE.test(meta)) return false;
  }
  return maxLen === 1 || sizeAttr === 1;
}

function findSplitOtpGroups(inputs: HTMLInputElement[], doc: Document): OtpTarget[] {
  const splitCandidates = inputs.filter(isSplitBoxCandidate);
  if (splitCandidates.length < 4) return [];

  const groups = new Map<HTMLElement, HTMLInputElement[]>();
  for (const input of splitCandidates) {
    // Group by closest reasonable container (parent or grandparent)
    const parent = input.parentElement;
    const container =
      parent && parent.querySelectorAll('input').length >= 4
        ? parent
        : parent?.parentElement;
    if (!container) continue;
    const arr = groups.get(container) || [];
    arr.push(input);
    groups.set(container, arr);
  }

  const results: OtpTarget[] = [];
  for (const [container, elements] of groups.entries()) {
    if (elements.length !== 4 && elements.length !== 6 && elements.length !== 7 && elements.length !== 8) {
      continue;
    }
    const first = elements[0];
    const contextText = `${container.textContent || ''} ${getNearbyFormContextText(first)} ${first.name} ${first.id} ${first.getAttribute('aria-label') || ''}`;
    if (NEGATIVE_FIELD_RE.test(contextText) && !POSITIVE_OTP_RE.test(contextText)) {
      continue;
    }
    let score = elements.length === 6 || elements.length === 8 ? 75 : 55;
    if (POSITIVE_OTP_RE.test(contextText)) score += 45;
    if (elements.some((el) => (el.getAttribute('autocomplete') || '').toLowerCase() === 'one-time-code')) {
      score += 40;
    }
    if (score >= 70) {
      results.push({
        kind: 'split',
        elements,
        expectedLength: elements.length,
        score,
      });
    }
  }
  void doc;
  return results;
}

export function scoreSingleOtpInput(el: HTMLInputElement, doc: Document): number {
  if (!isInputInteractive(el)) return -100;

  const type = (el.getAttribute('type') || 'text').toLowerCase();
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  const inputMode = (el.getAttribute('inputmode') || '').toLowerCase();
  const nameId = `${el.name || ''} ${el.id || ''} ${el.className || ''}`;
  const ariaAndPlaceholder = `${el.getAttribute('aria-label') || ''} ${el.placeholder || ''}`;
  const labelText = getLabelText(el, doc);
  const directMeta = `${nameId} ${ariaAndPlaceholder} ${labelText}`;
  const formText = getNearbyFormContextText(el);

  // Reject explicit non-OTP fields unless autocomplete="one-time-code" or strong OTP attr
  if (NEGATIVE_FIELD_RE.test(directMeta) && ac !== 'one-time-code' && !STRONG_FIELD_RE.test(directMeta)) {
    return -100;
  }

  // Never autofill password inputs unless explicitly marked as OTP/2FA/TOTP
  if (type === 'password' && ac !== 'one-time-code' && !STRONG_FIELD_RE.test(directMeta)) {
    return -100;
  }

  // Reject phone fields unless clearly OTP
  if (
    type === 'tel' &&
    /(?:phone|mobile|sđt|điện\s*thoại)/i.test(directMeta) &&
    ac !== 'one-time-code' &&
    !STRONG_FIELD_RE.test(directMeta)
  ) {
    return -100;
  }

  let score = 0;

  if (ac === 'one-time-code') score += 110;
  if (STRONG_FIELD_RE.test(directMeta)) score += 85;
  else if (POSITIVE_OTP_RE.test(directMeta)) score += 65;

  if (inputMode === 'numeric') score += 20;
  if (el.maxLength === 6 || el.maxLength === 8) score += 22;
  else if (el.maxLength === 7) score += 12;

  if (/^\d{6}$/.test(el.placeholder || '') || /000\s*000|123\s*456|xxxxxx/i.test(el.placeholder || '')) {
    score += 25;
  }

  if (POSITIVE_OTP_RE.test(formText)) {
    score += 35;
  }

  // Penalize generic long text inputs with large maxLength if no strong OTP signal
  if (el.maxLength > 20 && score < 80) {
    score -= 20;
  }

  return score;
}

export function findOtpInputTargets(doc: Document): OtpTarget[] {
  const allInputs = collectAllInputs(doc);
  const splitTargets = findSplitOtpGroups(allInputs, doc);
  const splitSet = new Set<HTMLInputElement>();
  for (const t of splitTargets) {
    if (t.kind === 'split') {
      t.elements.forEach((e) => splitSet.add(e));
    }
  }

  const singleTargets: OtpTarget[] = [];
  for (const input of allInputs) {
    if (splitSet.has(input)) continue;
    const score = scoreSingleOtpInput(input, doc);
    if (score >= 65) {
      const expectedLength =
        input.maxLength >= 5 && input.maxLength <= 8 ? input.maxLength : 6;
      singleTargets.push({
        kind: 'single',
        element: input,
        expectedLength,
        score,
      });
    }
  }

  return [...splitTargets, ...singleTargets].sort((a, b) => b.score - a.score);
}

export function extractPageIdentifiers(doc: Document): string[] {
  const found = new Set<string>();
  const ignoredEmailPrefixes = new Set([
    'support',
    'noreply',
    'no-reply',
    'help',
    'privacy',
    'security',
    'legal',
    'info',
    'contact',
  ]);

  const addCandidate = (raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length < 3 || trimmed.length > 120) return;
    if (trimmed.includes('@')) {
      const local = trimmed.split('@')[0].toLowerCase();
      if (ignoredEmailPrefixes.has(local)) return;
    }
    found.add(trimmed);
  };

  // 1. Explicit identity attributes used by Google, Microsoft, GitHub, Auth0, etc.
  const attrSelectors = [
    '[data-profile-identifier]',
    '[data-identifier]',
    '[data-email]',
    '[data-username]',
    '[data-user-email]',
    '[data-account]',
  ];
  for (const sel of attrSelectors) {
    doc.querySelectorAll(sel).forEach((el) => {
      for (const attr of [
        'data-profile-identifier',
        'data-identifier',
        'data-email',
        'data-username',
        'data-user-email',
        'data-account',
      ]) {
        addCandidate(el.getAttribute(attr));
      }
    });
  }

  // 2. Hidden / readonly username or email inputs carried over into Step 2
  doc
    .querySelectorAll(
      'input[type="hidden"], input[readonly], input[disabled], input[type="email"]'
    )
    .forEach((node) => {
      const inp = node as HTMLInputElement;
      const meta = `${inp.name} ${inp.id} ${inp.autocomplete}`.toLowerCase();
      if (
        /(email|user|login|account|identifier|handle)/.test(meta) &&
        inp.value &&
        !inp.value.includes(' ')
      ) {
        addCandidate(inp.value);
      }
    });

  // 3. Visible emails, masked emails, and @handles in main/form/header/chip text
  const scopeRoots = doc.querySelectorAll(
    'form, main, [role="dialog"], [role="main"], header, [class*="account" i], [class*="user" i], [class*="profile" i], [class*="identity" i]'
  );
  const textBlocks: string[] = [];
  if (scopeRoots.length > 0) {
    scopeRoots.forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (txt && txt.length < 4000) textBlocks.push(txt);
    });
  } else if (doc.body) {
    textBlocks.push((doc.body.innerText || doc.body.textContent || '').slice(0, 6000));
  }

  for (const block of textBlocks) {
    const emails = block.match(EMAIL_RE);
    if (emails) emails.forEach(addCandidate);
    const masked = block.match(MASKED_EMAIL_RE);
    if (masked) masked.forEach(addCandidate);

    let m: RegExpExecArray | null;
    HANDLE_RE.lastIndex = 0;
    while ((m = HANDLE_RE.exec(block)) !== null) {
      if (m[1]) addCandidate(m[1]);
    }
  }

  return Array.from(found);
}

const LOGIN_FIELD_RE =
  /(email|user|usr|uname|uid|login|account|acc|identifier|handle|phone|mobile|taikhoan|tendangnhap|ten_dang_nhap|nguoidung|manhanvien|tài\s*khoản|tên\s*đăng\s*nhập|đăng\s*nhập|người\s*dùng|mã\s*nhân\s*viên)/i;

export function extractLoginIdentifiersFromContainer(
  container: ParentNode,
  doc?: Document
): string[] {
  const results = new Set<string>();
  const inputs: HTMLInputElement[] =
    container instanceof Document
      ? collectAllInputs(container)
      : container instanceof ShadowRoot
        ? collectAllInputs(container)
        : Array.from(container.querySelectorAll('input'));
  const ownerDoc = doc || (container instanceof Document ? container : container.ownerDocument);

  let hasPasswordInput = false;
  inputs.forEach((node) => {
    if ((node.getAttribute('type') || '').toLowerCase() === 'password') {
      hasPasswordInput = true;
    }
  });

  inputs.forEach((node) => {
    const el = node as HTMLInputElement;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (
      type === 'password' ||
      type === 'hidden' ||
      type === 'checkbox' ||
      type === 'radio' ||
      type === 'submit' ||
      type === 'button' ||
      type === 'search' ||
      type === 'file'
    ) {
      return;
    }

    const val = (el.value || '').trim();
    if (!val || val.length < 2 || val.length > 120) return;
    // Skip pure 6-8 digit OTPs so we never treat an OTP code as a username!
    if (/^\d{6,8}$/.test(val)) return;

    const labelText = ownerDoc ? getLabelText(el, ownerDoc) : '';
    const extraAttrs = [
      el.getAttribute('aria-label'),
      el.getAttribute('formcontrolname'),
      el.getAttribute('ng-reflect-name'),
      el.getAttribute('data-testid'),
      el.getAttribute('data-field'),
    ]
      .filter(Boolean)
      .join(' ');

    const meta = `${type} ${el.name} ${el.id} ${el.autocomplete} ${el.placeholder} ${labelText} ${extraAttrs}`.toLowerCase();
    if (NEGATIVE_FIELD_RE.test(meta) || POSITIVE_OTP_RE.test(meta)) return;

    // On a form containing a password input, any visible text/email/tel input is almost certainly the login account
    const isVisibleTextInPasswordForm =
      hasPasswordInput &&
      (type === 'text' || type === 'email' || type === 'tel' || type === '');

    if (
      type === 'email' ||
      LOGIN_FIELD_RE.test(meta) ||
      val.includes('@') ||
      isVisibleTextInPasswordForm
    ) {
      results.add(val);
    }
  });

  return Array.from(results);
}

export function extractPageVisibleText(doc: Document): string {
  const root = doc.body || doc.documentElement;
  if (!root) return '';
  return (root.innerText || root.textContent || '').slice(0, 8000);
}

export function setNativeInputValue(el: HTMLInputElement, value: string): void {
  const proto = Object.getPrototypeOf(el) as HTMLInputElement;
  const descriptor =
    Object.getOwnPropertyDescriptor(proto, 'value') ||
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  el.dispatchEvent(new Event('focus', { bubbles: true }));
  el.dispatchEvent(
    new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: value.slice(-1) || '0',
    })
  );

  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }

  try {
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        data: value,
        inputType: 'insertText',
      })
    );
  } catch {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(
    new KeyboardEvent('keyup', {
      bubbles: true,
      key: value.slice(-1) || '0',
    })
  );
}

export function isTargetEmpty(target: OtpTarget): boolean {
  if (target.kind === 'single') {
    return (target.element.value || '').trim() === '';
  }
  return target.elements.every((el) => (el.value || '').trim() === '');
}

export function fillOtpTarget(target: OtpTarget, code: string): boolean {
  const cleanCode = code.replace(/\s+/g, '');
  if (!cleanCode) return false;

  if (target.kind === 'single') {
    target.element.focus();
    setNativeInputValue(target.element, cleanCode);
    return true;
  }

  const chars = cleanCode.split('');
  if (chars.length === 0) return false;

  target.elements[0]?.focus();
  for (let i = 0; i < target.elements.length; i++) {
    const ch = chars[i] ?? '';
    target.elements[i].focus();
    setNativeInputValue(target.elements[i], ch);
  }
  return true;
}

export function hasInvalidOtpError(doc: Document): boolean {
  const alertEls = doc.querySelectorAll(
    '[role="alert"], [aria-invalid="true"], .error, .alert-danger, .field-error, [class*="error" i]'
  );
  const errorRe =
    /(?:(?:invalid|wrong|incorrect|expired).{0,24}(?:code|otp|token|pin|passcode)|verification\s*failed|mã\s*(?:xác\s*(?:thực|minh|nhận)\s*)?(?:không\s*đúng|không\s*hợp\s*lệ|đã\s*hết\s*hạn))/i;

  for (let i = 0; i < alertEls.length; i++) {
    const txt = (alertEls[i].textContent || '').trim();
    if (txt && txt.length < 300 && errorRe.test(txt)) {
      return true;
    }
  }
  return false;
}
