import type {
  AutofillDiagnostics,
  LockMetadata,
  MatchResult,
  ParsedOtpInput,
  VaultEntry,
  VaultSettings,
} from '../core/types';

export interface CandidateWithCode {
  entry: VaultEntry;
  code: string;
  remainingSeconds: number;
  period: number;
  score: number;
  reasons: string[];
}

export interface PageMatchResponse {
  locked: boolean;
  settings: VaultSettings;
  match: MatchResult;
  candidatesWithCodes: CandidateWithCode[];
}

export type RuntimeMessage =
  | {
      type: 'RECORD_LOGIN_HINTS';
      payload: {
        hostname: string;
        identifiers: string[];
        source: 'input' | 'submit' | 'click-account' | 'url';
      };
    }
  | {
      type: 'RECORD_LOGIN_HINT';
      payload: {
        hostname: string;
        identifier: string;
        source: 'input' | 'submit' | 'click-account' | 'url';
      };
    }
  | {
      type: 'MATCH_AND_GENERATE';
      payload: {
        url: string;
        hostname: string;
        pageTitle: string;
        pageIdentifiers: string[];
        pageText?: string;
        localHints?: Array<{
          identifier: string;
          timestamp: number;
          source: 'input' | 'submit' | 'click-account' | 'url';
        }>;
        otpFieldsFound: number;
      };
    }
  | {
      type: 'MARK_ENTRY_USED';
      payload: {
        entryId: string;
        hostname: string;
        learnDomain: boolean;
        learnAlias?: string;
        incrementHotp?: boolean;
      };
    }
  | {
      type: 'GET_VAULT_STATE';
    }
  | {
      type: 'UNLOCK_VAULT';
      payload: { password: string };
    }
  | {
      type: 'LOCK_VAULT';
    }
  | {
      type: 'START_SCREEN_SCAN';
      payload?: { tabId?: number; windowId?: number };
    }
  | {
      type: 'SAVE_SCANNED_ACCOUNTS';
      payload: { entries: ParsedOtpInput[] };
    }
  | {
      type: 'FILL_ENTRY_ON_TAB';
      payload: { tabId: number; entryId: string; code: string; hostname?: string };
    }
  | {
      type: 'GET_DIAGNOSTICS';
      payload?: { tabId?: number };
    }
  | {
      type: 'DECODE_QR_DATA_URL';
      payload: { dataUrl: string };
    }
  | {
      type: 'TOAST_NOTIFY';
      payload: { message: string; kind?: 'success' | 'error' | 'info' };
    };

export type TabMessage =
  | {
      type: 'TRIGGER_AUTOFILL_NOW';
      payload?: { entryId?: string; code?: string };
    }
  | {
      type: 'SHOW_SCANNER_OVERLAY';
      payload: { screenshotDataUrl: string };
    }
  | {
      type: 'SHOW_PAGE_TOAST';
      payload: { message: string; kind: 'success' | 'error' | 'info' };
    };

export interface VaultStateResponse {
  entries: VaultEntry[];
  settings: VaultSettings;
  lockMeta: LockMetadata | null;
  locked: boolean;
}

export type DiagnosticsMap = Record<number, AutofillDiagnostics>;
