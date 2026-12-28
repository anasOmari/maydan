import { ListingStatus } from '@prisma/client';

/**
 * Single source of truth for off-platform contact-leak detection (T42).
 * Used by listing create / price edit (title + description hold), chat
 * send (block), and listing image upload (block). No other file may
 * define its own phone/link pattern.
 *
 * False-positive guard: a bare number is never enough. A phone must have
 * phone structure (Jordanian 07[789] + 7 digits, +962/00962 form, an
 * explicit +/00 international prefix with 8-15 digits, or a local
 * 0-prefixed 9-11 digit mobile/landline shape), so legit specs such as
 * "3 غرف", "موديل 2024", "120 متر", prices and dates pass.
 */
export const CONTACT_LEAK_RISK_SCORE = 75;

export const CONTACT_LEAK_REVIEW_MESSAGE_AR =
  'إعلانك بانتظار مراجعة الأدمن لاحتوائه على بيانات تواصل خارج المنصة، ولن يظهر بالتصفح حتى تتم مراجعته.';

export type ContactLeakType =
  | 'phone'
  | 'messaging_number'
  | 'email'
  | 'url'
  | 'domain';

export interface ContactLeakEvaluation {
  flagged: boolean;
  type: ContactLeakType | null;
  /** Matched text from the original input (bounded), for the admin queue. */
  snippet: string | null;
  field: 'title' | 'description' | null;
  riskScore: number;
  nextStatus: ListingStatus;
}

const SNIPPET_MAX = 80;
// Optional separator allowed between phone digits: space, dash, dot,
// parentheses — catches "079 123 4567", "079-123-4567", "0 7 9 1 ...".
const SEP = '[\\s\\-.()]?';
const d = (pattern: string) =>
  pattern.split('').join(SEP);
// Digit-run boundaries: not part of a longer digit sequence.
const BEFORE = '(?<![\\d+])';
const AFTER = '(?!\\d)';

const PHONE_PATTERNS: RegExp[] = [
  // Jordan international: +962 / 00962 / 962 then 7[789] + 7 digits.
  new RegExp(
    `${BEFORE}(?:\\+${d('962')}|${d('00962')}|${d('962')})${SEP}${d('7')}[789](?:${SEP}\\d){7}${AFTER}`,
  ),
  // Jordan local mobile: 07[789] + 7 digits.
  new RegExp(`${BEFORE}${d('07')}[789](?:${SEP}\\d){7}${AFTER}`),
  // Egypt local mobile: 01[0125] + 8 digits.
  new RegExp(`${BEFORE}${d('01')}[0125](?:${SEP}\\d){8}${AFTER}`),
  // Other local mobile/landline shape: 0 + 8..10 digits (9-11 total).
  new RegExp(`${BEFORE}0(?:${SEP}\\d){8,10}${AFTER}`),
  // International with explicit + prefix: 8-15 digits total.
  new RegExp(`${BEFORE}\\+[1-9](?:${SEP}\\d){7,14}${AFTER}`),
  // International with explicit 00 prefix: 10-17 digits total.
  new RegExp(`${BEFORE}00[1-9](?:${SEP}\\d){7,14}${AFTER}`),
];

const EMAIL_PATTERN =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s]+/i;
// Bare domains only with a known TLD, so "120.5 متر" / versions pass.
const DOMAIN_PATTERN =
  /(?<![\w@.-])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:com|net|org|io|me|info|biz|co|jo|sa|ae|eg|qa|kw|bh|om|ly|ps|lb|sy|iq|ye|ma|dz|tn|app|site|online|store|shop|link|live|xyz|top|club|pro|dev|tech|digital|agency|company|group|world|today|page|website|space|fun|vip|one|icu|buzz|click|social|chat|call|contact|phone|wa|tg)\b(?![\w-])/i;

const MESSAGING_KEYWORD =
  /whats\s?app|واتساب|واتس\s?اب|واتس|telegram|تلغرام|تليجرام|تيليجرام|تيلغرام/i;
const MESSAGING_WINDOW = 40;

interface Match {
  type: ContactLeakType;
  index: number;
  text: string;
  priority: number;
}

/** Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits -> ASCII.
 * Length-preserving, so match indices map back to the original text. */
export function normalizeContactDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => {
    const code = ch.charCodeAt(0);
    const zero = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - zero);
  });
}

function findMatches(
  normalized: string,
  options: { bareDomains: boolean },
): Match[] {
  const matches: Match[] = [];
  const push = (
    type: ContactLeakType,
    priority: number,
    m: RegExpMatchArray | null,
  ) => {
    if (m && m.index !== undefined) {
      matches.push({ type, priority, index: m.index, text: m[0] });
    }
  };

  push('email', 2, normalized.match(EMAIL_PATTERN));
  push('url', 2, normalized.match(URL_PATTERN));
  if (options.bareDomains) {
    push('domain', 3, normalized.match(DOMAIN_PATTERN));
  }

  // Earliest phone match across all phone shapes.
  let phone: RegExpMatchArray | null = null;
  for (const pattern of PHONE_PATTERNS) {
    const m = normalized.match(pattern);
    if (m && m.index !== undefined) {
      if (!phone || m.index < (phone.index ?? Infinity)) phone = m;
    }
  }
  if (phone && phone.index !== undefined) {
    const window = normalized.slice(
      Math.max(0, phone.index - MESSAGING_WINDOW),
      phone.index + phone[0].length + MESSAGING_WINDOW,
    );
    const messaging = MESSAGING_KEYWORD.test(window);
    matches.push({
      type: messaging ? 'messaging_number' : 'phone',
      priority: messaging ? 1 : 4,
      index: phone.index,
      text: phone[0],
    });
  }
  return matches;
}

/**
 * Evaluate one text. Messaging-app mention alone does not flag; it only
 * upgrades a nearby phone number to `messaging_number`.
 * `bareDomains:false` is for binary-ish input (image metadata) where a
 * bare-domain shape could occur by chance; phones/emails/URLs still block.
 */
export function evaluateContactText(
  value: string,
  options: { bareDomains?: boolean } = {},
): { flagged: boolean; type: ContactLeakType | null; snippet: string | null } {
  const text = typeof value === 'string' ? value : '';
  if (!text.trim()) return { flagged: false, type: null, snippet: null };
  const normalized = normalizeContactDigits(text);
  const matches = findMatches(normalized, {
    bareDomains: options.bareDomains !== false,
  });
  if (matches.length === 0) {
    return { flagged: false, type: null, snippet: null };
  }
  matches.sort((a, b) => a.priority - b.priority || a.index - b.index);
  const best = matches[0];
  return {
    flagged: true,
    type: best.type,
    snippet: text.slice(best.index, best.index + best.text.length).slice(0, SNIPPET_MAX),
  };
}

/** Listing title + description evaluation for the pending_review hold. */
export function evaluateListingContactLeak(
  title: string,
  description: string,
): ContactLeakEvaluation {
  const fromTitle = evaluateContactText(title);
  const hit = fromTitle.flagged
    ? { ...fromTitle, field: 'title' as const }
    : { ...evaluateContactText(description), field: 'description' as const };
  if (!hit.flagged) {
    return {
      flagged: false,
      type: null,
      snippet: null,
      field: null,
      riskScore: 0,
      nextStatus: ListingStatus.active,
    };
  }
  return {
    flagged: true,
    type: hit.type,
    snippet: hit.snippet,
    field: hit.field,
    riskScore: CONTACT_LEAK_RISK_SCORE,
    nextStatus: ListingStatus.pending_review,
  };
}
