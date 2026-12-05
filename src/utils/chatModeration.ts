const VULGAR_WORDS = [
  'fuck',
  'fucking',
  'fucker',
  'fucked',
  'fucks',
  'motherfucker',
  'shit',
  'bullshit',
  'shitty',
  'bitch',
  'bitches',
  'asshole',
  'bastard',
  'cunt',
  'dick',
  'cock',
  'pussy',
  'whore',
  'slut',
  'nigger',
  'nigga',
  'faggot',
  'fag',
  'retard',
  'retarded',
  'rape',
  'rapist',
  'porn',
  'porno',
  'pornography',
  'xxx',
  'nude',
  'nudes',
  'hentai',
  'bhenchod',
  'behenchod',
  'madarchod',
  'bhosdike',
  'bhosdi',
  'chutiya',
  'chut',
  'gandu',
  'randi',
  'harami',
  'kamina',
  'machikne',
  'muji',
  'lado',
  'puti',
  'chikne',
];

const URL_PROTOCOLS_RE =
  /(https?:\/\/|ftp:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|goo\.gl\/|discord\.gg|discord\.com\/invite|youtu\.be\/|instagram\.com\/|facebook\.com\/|tiktok\.com\/|telegram\.me\/)/i;

const DOMAIN_LINK_RE =
  /\b[a-z0-9-]{2,}\.(com|net|org|io|xyz|gg|tv|info|biz|top|club|site|online|link|cc|ly|vip|shop|store|pro|app|dev|fun|stream|cricket|bet|casino|co\.uk|co\.in|com\.np|com\.au|com\.pk|com\.bd)\b/i;

const OBFUSCATED_LINK_RE =
  /\b[a-z0-9-]{2,}\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\s+dot\s+)\s*(com|net|org|io|xyz|gg|tv|me|in|np|co|info|link|live)\b/i;

const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;

const TRUSTED_EXTERNAL_GIF_RE =
  /^https:\/\/(media[0-9]*\.giphy\.com|i\.giphy\.com|media\.tenor\.com|c\.tenor\.com)\/[a-zA-Z0-9_\-./?=&%]+$/;

const LOCAL_GIF_RE = /^\/gifs\/[a-z0-9-]+\.gif$/;

function stripHiddenAndNormalize(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i')
    .toLowerCase();
}

function collapseRepeatedLetters(word: string): string {
  return word.replace(/(.)\1{2,}/g, '$1$1').replace(/(.)\1+/g, '$1');
}

export function hasBlockedUrl(raw: string): boolean {
  const cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!cleaned) return false;
  return (
    URL_PROTOCOLS_RE.test(cleaned) ||
    DOMAIN_LINK_RE.test(cleaned) ||
    OBFUSCATED_LINK_RE.test(cleaned) ||
    IPV4_RE.test(cleaned)
  );
}

export function hasVulgarLanguage(
  raw: string,
  customBlockedWords: string[] = []
): boolean {
  if (!raw.trim()) return false;
  const normalized = stripHiddenAndNormalize(raw);
  const directTokens = normalized
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const mergedWords = new Set<string>(VULGAR_WORDS);
  for (const w of customBlockedWords) {
    const clean = w.trim().toLowerCase();
    if (clean.length >= 2) mergedWords.add(clean);
  }

  // Word-level + stretched-character check (e.g. fuuuuck, sh1t)
  for (const token of directTokens) {
    if (mergedWords.has(token)) return true;
    const collapsed = collapseRepeatedLetters(token);
    if (mergedWords.has(collapsed)) return true;
    const singleCollapsed = token.replace(/(.)\1+/g, '$1');
    if (mergedWords.has(singleCollapsed)) return true;
  }

  // Space-separated evasion check (e.g. "f u c k", "s h i t")
  const compressed = normalized.replace(/[^a-z]/g, '');
  if (compressed.length >= 4) {
    const severeTerms = [
      'fuck',
      'motherfucker',
      'bullshit',
      'bitch',
      'asshole',
      'nigger',
      'faggot',
      'bhenchod',
      'madarchod',
      'bhosdike',
      'chutiya',
      'machikne',
    ];
    for (const term of severeTerms) {
      if (compressed.includes(term)) return true;
    }
    for (const custom of customBlockedWords) {
      const c = custom.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (c.length >= 4 && compressed.includes(c)) return true;
    }
  }

  return false;
}

export function detectSpamText(
  text: string,
  recentHistory: { text: string; at: number }[]
): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Duplicate identical message within 30 seconds
  const now = Date.now();
  const normalized = trimmed.toLowerCase();
  if (
    recentHistory.some(
      (item) => now - item.at < 30000 && item.text.toLowerCase() === normalized
    )
  ) {
    return 'Spam blocked: avoid sending the exact same message repeatedly.';
  }

  // Excessive repeated identical characters (e.g. aaaaaaa, !!!!!!!)
  if (/(.)\1{6,}/.test(trimmed)) {
    return 'Spam blocked: avoid repeating the same character many times.';
  }

  // Repeated identical word flood (e.g. "win win win win win")
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 5) {
    const freq = new Map<string, number>();
    for (const w of words) {
      const next = (freq.get(w) || 0) + 1;
      freq.set(w, next);
      if (next >= 5 && next >= words.length * 0.6) {
        return 'Spam blocked: avoid repeating the same word repeatedly.';
      }
    }
  }

  // Long all-caps shout spam (>= 22 letters and >= 85% uppercase)
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 22) {
    const uppers = letters.replace(/[^A-Z]/g, '').length;
    if (uppers / letters.length >= 0.85) {
      return 'Please avoid long ALL-CAPS spam messages.';
    }
  }

  // Excessive emoji flood (> 10 emojis in one message)
  const emojiMatches = trimmed.match(/\p{Extended_Pictographic}/gu);
  if (emojiMatches && emojiMatches.length > 10) {
    return 'Spam blocked: maximum 10 emojis per message.';
  }

  return null;
}

export function isAllowedGifUrl(
  raw: string,
  allowGifs = true,
  allowCustomGifUrls = true
): boolean {
  if (!allowGifs) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 400) return false;
  if (LOCAL_GIF_RE.test(trimmed)) return true;
  if (!allowCustomGifUrls) return false;
  return TRUSTED_EXTERNAL_GIF_RE.test(trimmed);
}

export interface ChatValidationInput {
  author: string;
  text: string;
  gifUrl?: string;
  customBlockedWords?: string[];
  allowGifs?: boolean;
  allowCustomGifUrls?: boolean;
  bypassSpamChecks?: boolean;
  recentHistory?: { text: string; at: number }[];
}

export type ChatValidationResult =
  | { ok: true; cleanAuthor: string; cleanText: string; validGifUrl?: string }
  | { ok: false; reason: string; violationType: 'url' | 'vulgar' | 'spam' | 'gif' };

export function validateChatSubmission(
  input: ChatValidationInput
): ChatValidationResult {
  const cleanAuthor =
    input.author
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24) || 'Fan';

  const cleanText = input.text
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);

  const customWords = input.customBlockedWords || [];

  if (hasBlockedUrl(cleanAuthor) || hasBlockedUrl(cleanText)) {
    return {
      ok: false,
      violationType: 'url',
      reason: 'Links, websites, and invite URLs are blocked in live chat.',
    };
  }

  if (
    hasVulgarLanguage(cleanAuthor, customWords) ||
    hasVulgarLanguage(cleanText, customWords)
  ) {
    return {
      ok: false,
      violationType: 'vulgar',
      reason: 'Vulgar, abusive, or offensive language is not allowed in live chat.',
    };
  }

  if (!input.bypassSpamChecks && cleanText) {
    const spamMsg = detectSpamText(cleanText, input.recentHistory || []);
    if (spamMsg) {
      return {
        ok: false,
        violationType: 'spam',
        reason: spamMsg,
      };
    }
  }

  let validGifUrl: string | undefined;
  if (input.gifUrl && input.gifUrl.trim()) {
    const allowGifs = input.allowGifs ?? true;
    const allowCustom = input.allowCustomGifUrls ?? true;
    if (!isAllowedGifUrl(input.gifUrl, allowGifs, allowCustom)) {
      return {
        ok: false,
        violationType: 'gif',
        reason: !allowGifs
          ? 'GIFs are temporarily disabled by an admin.'
          : 'Only bundled sports GIFs or Giphy/Tenor GIF URLs are allowed.',
      };
    }
    validGifUrl = input.gifUrl.trim();
  }

  if (!cleanText && !validGifUrl) {
    return {
      ok: false,
      violationType: 'spam',
      reason: 'Enter a message or pick a sports GIF.',
    };
  }

  return { ok: true, cleanAuthor, cleanText, validGifUrl };
}
