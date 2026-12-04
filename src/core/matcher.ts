import { extractRegistrableDomain, inferDomainsForIssuer } from './domain-map';
import type {
  LoginHintRecord,
  MatchCandidate,
  MatchResult,
  VaultEntry,
} from './types';

export interface MatchContext {
  hostname: string;
  url?: string;
  pageTitle?: string;
  pageIdentifiers?: string[];
  pageText?: string;
  tabId?: number;
  loginHints?: LoginHintRecord[];
  entries: VaultEntry[];
  now?: number;
}

function normalizeText(s: string): string {
  return s.trim().toLowerCase();
}

function normalizeHandle(s: string): string {
  return s.trim().toLowerCase().replace(/^@+/, '');
}

export function extractIdentifiersFromUrl(rawUrl?: string): string[] {
  if (!rawUrl) return [];
  try {
    const parsed = new URL(rawUrl);
    const out: string[] = [];
    const paramNames = [
      'login_hint',
      'email',
      'user',
      'username',
      'account',
      'identifier',
      'login',
      'user_id',
      'uid',
    ];
    for (const name of paramNames) {
      const val = parsed.searchParams.get(name);
      if (val && val.trim().length >= 2 && val.trim().length <= 120) {
        out.push(val.trim());
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function matchesMaskedIdentifier(candidate: string, masked: string): boolean {
  const cand = normalizeHandle(candidate);
  const rawMask = normalizeHandle(masked);
  if (!cand || !rawMask) return false;
  if (!/[*•·xX]{2,}/.test(rawMask) && !rawMask.includes('*') && !rawMask.includes('•')) {
    return false;
  }

  // Must contain at least 2 literal non-mask, non-punctuation characters to avoid matching everything
  const literalChars = rawMask.replace(/[*•·@._\-+]/g, '');
  if (literalChars.length < 2) return false;

  // Replace sequences of mask characters (*, •, ·) with .+ or .*
  const escaped = rawMask
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[*•·]+/g, '.*');

  try {
    const re = new RegExp(`^${escaped}$`, 'i');
    return re.test(cand);
  } catch {
    return false;
  }
}

function scoreDomainMatch(
  entry: VaultEntry,
  hostname: string,
  registrableDomain: string,
  pageTitle: string
): { score: number; reasons: string[] } {
  const normHost = normalizeText(hostname);
  const normReg = normalizeText(registrableDomain);
  const allEntryDomains = new Set<string>([
    ...entry.domains.map(normalizeText),
    ...inferDomainsForIssuer(entry.issuer, entry.account).map(normalizeText),
  ]);

  let bestScore = 0;
  const reasons: string[] = [];

  for (const d of allEntryDomains) {
    if (!d) continue;
    const dReg = extractRegistrableDomain(d);
    if (d === normHost) {
      if (bestScore < 500) {
        bestScore = 500;
        reasons.push(`Khớp chính xác host (${d})`);
      }
    } else if (normHost.endsWith(`.${d}`) || d.endsWith(`.${normHost}`)) {
      if (bestScore < 420) {
        bestScore = 420;
        reasons.push(`Khớp subdomain (${d})`);
      }
    } else if (dReg && normReg && dReg === normReg) {
      if (bestScore < 360) {
        bestScore = 360;
        reasons.push(`Khớp tên miền (${normReg})`);
      }
    }
  }

  // Fallback fuzzy issuer check against hostname / page title
  if (bestScore === 0) {
    const issuerClean = entry.issuer.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const hostClean = normHost.replace(/[^a-z0-9]/g, '');
    const titleClean = pageTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (issuerClean.length >= 3) {
      if (hostClean.includes(issuerClean)) {
        bestScore = 240;
        reasons.push(`Tên dịch vụ "${entry.issuer}" khớp URL`);
      } else if (titleClean.includes(issuerClean)) {
        bestScore = 140;
        reasons.push(`Tên dịch vụ "${entry.issuer}" khớp tiêu đề trang`);
      }
    }
  }

  return { score: bestScore, reasons };
}

function scoreAccountIdentifierMatch(
  entry: VaultEntry,
  identifiers: Array<{ value: string; weightMultiplier: number; sourceLabel: string }>
): { score: number; reasons: string[] } {
  const entryAccounts = [entry.account, ...entry.loginAliases]
    .map((a) => normalizeHandle(a))
    .filter(Boolean);

  if (entryAccounts.length === 0 || identifiers.length === 0) {
    return { score: 0, reasons: [] };
  }

  let bestScore = 0;
  const reasons: string[] = [];

  for (const identObj of identifiers) {
    const ident = normalizeHandle(identObj.value);
    if (!ident || ident.length < 2) continue;

    const identLocal = ident.includes('@') ? ident.split('@')[0] : ident;

    for (const acc of entryAccounts) {
      const accLocal = acc.includes('@') ? acc.split('@')[0] : acc;
      let raw = 0;
      let reason = '';

      if (acc === ident) {
        raw = 1000;
        reason = `Khớp chính xác tài khoản (${identObj.value}) từ ${identObj.sourceLabel}`;
      } else if (accLocal.length >= 3 && accLocal === identLocal) {
        // Only treat local-part match as strong if domain wasn't conflicting
        const identHasAt = ident.includes('@');
        const accHasAt = acc.includes('@');
        if (!identHasAt || !accHasAt || ident.split('@')[1] === acc.split('@')[1]) {
          raw = 720;
          reason = `Khớp tên đăng nhập (${identObj.value}) từ ${identObj.sourceLabel}`;
        }
      } else if (matchesMaskedIdentifier(acc, identObj.value)) {
        raw = 650;
        reason = `Khớp tài khoản ẩn (${identObj.value}) từ ${identObj.sourceLabel}`;
      } else if (
        ident.length >= 4 &&
        acc.length >= 4 &&
        (acc.includes(ident) || ident.includes(acc))
      ) {
        raw = 350;
        reason = `Khớp một phần (${identObj.value}) từ ${identObj.sourceLabel}`;
      }

      const weighted = Math.round(raw * identObj.weightMultiplier);
      if (weighted > bestScore) {
        bestScore = weighted;
        reasons.length = 0;
        reasons.push(reason);
      }
    }
  }

  return { score: bestScore, reasons };
}

export function matchVaultEntries(ctx: MatchContext): MatchResult {
  const now = ctx.now ?? Date.now();
  const hostname = normalizeText(ctx.hostname);
  const registrableDomain = extractRegistrableDomain(hostname);
  const pageTitle = ctx.pageTitle || '';

  const urlIdents = extractIdentifiersFromUrl(ctx.url);
  const pageIdents = (ctx.pageIdentifiers || []).filter(Boolean);
  const allFreshHints = (ctx.loginHints || [])
    .filter((h) => now - h.timestamp <= 20 * 60 * 1000)
    .sort((a, b) => b.timestamp - a.timestamp);

  // Keep only the latest login batch (same tabId & within 5s of newest hint) so an older Account 1 login never collides with Account 2!
  const newestHint = allFreshHints[0];
  const freshHints = newestHint
    ? allFreshHints.filter(
        (h) =>
          h.tabId === newestHint.tabId &&
          newestHint.timestamp - h.timestamp <= 5000
      )
    : [];

  // Build weighted identifier list
  const weightedIdentifiers: Array<{
    value: string;
    weightMultiplier: number;
    sourceLabel: string;
  }> = [];

  for (const id of pageIdents) {
    weightedIdentifiers.push({
      value: id,
      weightMultiplier: 1.0,
      sourceLabel: 'trang 2FA',
    });
  }
  for (const id of urlIdents) {
    weightedIdentifiers.push({
      value: id,
      weightMultiplier: 0.95,
      sourceLabel: 'URL',
    });
  }
  freshHints.forEach((hint, idx) => {
    const hintReg = extractRegistrableDomain(hint.hostname || hint.domain);
    const sameDomain =
      hintReg === registrableDomain ||
      hint.hostname === hostname ||
      !hintReg;
    const isFreshSameTabSso =
      typeof ctx.tabId === 'number' &&
      hint.tabId === ctx.tabId &&
      now - hint.timestamp <= 5 * 60 * 1000;
    if (!sameDomain && !isFreshSameTabSso) return;

    const decay = idx === 0 ? 1.05 : Math.max(0.65, 1.0 - idx * 0.12);
    const sourceBoost = hint.source === 'submit' || hint.source === 'click-account' ? 1.05 : 0.95;
    const domainFactor = sameDomain ? 1.0 : 0.85;
    weightedIdentifiers.push({
      value: hint.identifier,
      weightMultiplier: decay * sourceBoost * domainFactor,
      sourceLabel: 'bước đăng nhập trước',
    });
  });

  const normalizedPageText = (ctx.pageText || '').toLowerCase();

  const candidates: MatchCandidate[] = [];

  for (const entry of ctx.entries) {
    if (entry.autoFillMode === 'off') continue;

    const dom = scoreDomainMatch(entry, hostname, registrableDomain, pageTitle);
    const acc = scoreAccountIdentifierMatch(entry, weightedIdentifiers);

    // Check if non-email account/alias appears as a distinct token inside visible 2FA page text
    let tokenScore = 0;
    const tokenReasons: string[] = [];
    if (dom.score > 0 && acc.score === 0 && normalizedPageText) {
      const names = [entry.account, ...entry.loginAliases]
        .map((n) => normalizeHandle(n))
        .filter((n) => n.length >= 4);
      for (const name of names) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const tokenRe = new RegExp(`(^|[^a-z0-9_.-])${escaped}([^a-z0-9_.-]|$)`, 'i');
        if (tokenRe.test(normalizedPageText)) {
          tokenScore = 760;
          tokenReasons.push(`Tìm thấy tài khoản "${name}" trên trang 2FA`);
          break;
        }
      }
    }

    const bestAccScore = Math.max(acc.score, tokenScore);
    const bestAccReasons = acc.score >= tokenScore ? acc.reasons : tokenReasons;

    // Require either a domain match OR a very strong explicit identifier match (e.g., exact email on same SSO portal)
    if (dom.score === 0 && bestAccScore < 700) continue;

    const recencyBonus = entry.lastUsedAt
      ? Math.max(0, 15 - Math.floor((now - entry.lastUsedAt) / (1000 * 60 * 60 * 24)))
      : 0;

    const totalScore = dom.score + bestAccScore + recencyBonus;
    candidates.push({
      entry,
      score: totalScore,
      domainScore: dom.score,
      accountScore: bestAccScore,
      reasons: [...dom.reasons, ...bestAccReasons],
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.entry.lastUsedAt || 0) - (a.entry.lastUsedAt || 0);
  });

  const extractedIdentifiers = Array.from(new Set([...pageIdents, ...urlIdents]));
  const hintIdentifiers = Array.from(new Set(freshHints.map((h) => h.identifier)));

  if (candidates.length === 0) {
    return {
      decision: 'none',
      bestMatch: null,
      candidates: [],
      extractedIdentifiers,
      hintIdentifiers,
    };
  }

  const top = candidates[0];
  if (top.entry.autoFillMode === 'ask') {
    return {
      decision: 'pick',
      bestMatch: top,
      candidates,
      extractedIdentifiers,
      hintIdentifiers,
    };
  }

  // Only one matching candidate on this site -> autofill automatically (if domain match >= 240)
  if (candidates.length === 1 && top.domainScore >= 240) {
    return {
      decision: 'autofill',
      bestMatch: top,
      candidates,
      extractedIdentifiers,
      hintIdentifiers,
    };
  }

  // Multiple accounts for this site: autofill only if account identifier clearly singles out the winner!
  const runnerUp = candidates[1];
  const scoreMargin = runnerUp ? top.score - runnerUp.score : top.score;
  if (top.accountScore >= 550 && scoreMargin >= 250) {
    return {
      decision: 'autofill',
      bestMatch: top,
      candidates,
      extractedIdentifiers,
      hintIdentifiers,
    };
  }

  return {
    decision: 'pick',
    bestMatch: top,
    candidates,
    extractedIdentifiers,
    hintIdentifiers,
  };
}
