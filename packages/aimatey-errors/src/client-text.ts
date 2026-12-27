/**
 * Error texts for clients.
 *
 * The text of a provider can name things of the operator: accounts, users, projects, internal
 * servers, or the end of a key. The operator needs that, and a client does not.
 */

/** `:` and `/` in an ARN, which can be encoded for a URL. */
const COLON = '(?::|%3A)';
const SLASH = '(?:/|%2F)';
/** What can be between a word and its id, such as `: "` or ` (`. */
const GAP = '["\'`]?[\\s:=#(\\["\'`]{1,4}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PORT = '(?::\\d{1,5})?';
const OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';

const MASKS: ReadonlyArray<readonly [RegExp, string]> = [
  // The account in an ARN of AWS, and the name of a user or role. The rest says what is missing.
  [
    new RegExp(
      `(\\barn${COLON}aws[\\w-]*${COLON}[\\w-]*${COLON}[\\w-]*${COLON})\\d{12}(?!\\d)`,
      'gi'
    ),
    '$1[account]',
  ],
  [
    new RegExp(
      `(\\barn${COLON}aws[\\w-]*${COLON}(?:iam|sts)${COLON}{2}(?:\\[account\\])?${COLON}` +
        `[\\w-]+${SLASH})[\\w+=,.@/%-]*[\\w+=@/-]`,
      'gi'
    ),
    '$1[name]',
  ],
  // Only next to the word: other numbers, such as limits, have to stay
  [
    new RegExp(
      `(\\baccount[\\s_-]?(?:ids?|numbers?)?${GAP}(?:is )?["'\`]?)(?:\\d{12}|\\d{4}-\\d{4}-\\d{4})(?!\\d)`,
      'gi'
    ),
    '$1[account]',
  ],
  // Google
  [/(\bprojects\/)[\w.:-]*[\w-]/gi, '$1[project]'],
  [new RegExp(`(\\bproject[\\s_-]?(?:number|id)?${GAP})\\d{6,}(?!\\d)`, 'gi'), '$1[project]'],
  // OpenAI and compatible ones: an id has digits or capitals, a word has not
  [/\b(org[-_]|proj_)(?=[a-z]*[0-9A-Z])[A-Za-z0-9]{6,}\b/g, '$1[id]'],
  [/\buser-[A-Za-z0-9]{20,}\b/g, 'user-[id]'],
  // Azure and Anthropic
  [
    new RegExp(
      `(\\b(?:organi[sz]ation|workspace|tenant|subscription)s?[\\s_-]?(?:id)?(?:/|${GAP}))${UUID}`,
      'gi'
    ),
    '$1[id]',
  ],
  [/(?<![\w.+-])[\w.+-]{1,64}@(?:[\w-]{1,63}\.){1,8}[a-z]{2,}\b/gi, '[email]'],
  // Keys, and what is left of one that was shortened: `sk-...wxyz`, `****wxyz`
  [
    /\b(?:sk-[\w-]{10,}|AIza[\w-]{20,}|gh[pousr]_\w{16,}|hf_\w{16,}|gsk_\w{16,}|A[KS]IA[A-Z0-9]{12,})/g,
    '[key]',
  ],
  [/(?<![\w-])[a-z]{2,8}[-_][\w-]{0,64}(?:\*{2,256}|\.{3}|…)[\w*-]{0,256}\w/gi, '[key]'],
  [/(?<![\w*-])[\w-]{0,64}\*{4,256}[\w*-]{0,256}\w|(?<![\w*-])[\w-]{1,64}\*{4,256}/g, '[key]'],
  [/(\b(?:key|token)\b[^.\n]{0,30}\bending (?:in|with) ["'`]?)[\w-]+/gi, '$1[key]'],
  // Addresses in a private network
  [
    new RegExp(
      `(?<![\\w.])(?:10\\.${OCTET}|192\\.168|172\\.(?:1[6-9]|2\\d|3[01])|169\\.254|` +
        `100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7]))\\.${OCTET}\\.${OCTET}${PORT}(?![\\w]|\\.\\d)`,
      'g'
    ),
    '[address]',
  ],
  [/(?<![\w:])f(?:[cd][0-9a-f]{2}|e[89ab][0-9a-f])(?::[0-9a-f]{0,4}){2,7}(?![\w:])/gi, '[address]'],
  [
    new RegExp(
      `(?<![\\w.-])(?:[a-z0-9_-]{1,63}\\.){1,8}(?:internal|local|localdomain|lan|corp|intranet|home\\.arpa)` +
        `${PORT}(?![\\w-]|\\.\\w)`,
      'gi'
    ),
    '[host]',
  ],
  // A host without a domain is one of a private network too
  [
    new RegExp(`(\\bhttps?://)(?!localhost\\b)[a-z0-9_-]+${PORT}(?=[/\\s"'\`),;?]|\\.?$)`, 'gi'),
    '$1[host]',
  ],
  [/(\b(?:ENOTFOUND|EAI_AGAIN) )[\w-]+(?![\w.-])/g, '$1[host]'],
  // The home folder of the server
  [/((?:^|[\s"'`(=:])(?:\/Users\/|\/home\/|[A-Z]:\\Users\\))[^/\\\s"'`]+/gi, '$1[name]'],
];

/**
 * An error text for clients: `text` without what names the operator. These are accounts, the
 * users and roles of AWS, projects and organizations, email addresses, addresses of a private
 * network, home folders, and the rests of keys. Model names, parameters, limits and request ids
 * stay, so that the text still says what to change.
 *
 * It goes by patterns, which never find everything. For people that you do not know, show
 * {@link toUserMessage}. Log the error itself: this text is not enough to find a mistake.
 */
export function maskIdentifiers(text: string): string {
  return MASKS.reduce((masked, [pattern, mask]) => masked.replace(pattern, mask), text);
}
