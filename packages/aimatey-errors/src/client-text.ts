/**
 * Error texts for clients.
 *
 * The text of a provider can name things of the operator: accounts, users, projects, internal
 * servers, or the end of a key. The operator needs that, and a client does not.
 */

/** `:` and `/` in an ARN, which can be encoded for a URL. */
const COLON = '(?::|%3A)';
const SLASH = '(?:\\\\?/|%2F)';
/** What can be between a word and its id, such as `: "` or ` (`. */
const GAP = '["\'`]?[\\s:=#(\\["\'`]{1,4}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PORT = '(?::\\d{1,5})?';
/** The id of a project of Google, but not words such as `per-minute` or `read-only`. */
const PROJECT =
  '(?!(?:per-[a-z]+|pre-paid|read-only|pay-as-you-go)(?![\\w-]))' +
  '(?=[a-z]*[\\d-])[a-z][a-z0-9-]{4,28}[a-z0-9]\\b';
const PRIVATE_DOMAIN = 'internal|local|localdomain|lan|corp|intranet|home\\.arpa';
const OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';

/** A key that was shortened begins with one of these. */
const KEY_PREFIX = '(?:sk|pk|rk|gsk|xai|hf|key|api)[-_]';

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
        `[\\w-]+${SLASH})[\\w+=,.@/%\\\\-]*[\\w+=@/-]`,
      'gi'
    ),
    '$1[name]',
  ],
  // Only next to the word: other numbers, such as limits, have to stay
  [
    new RegExp(
      `(account(?:s|_?ids?|_?numbers?)?(?: (?:with|ids?|numbers?|is)){0,3}${GAP}(?:is )?["'\`]?)` +
        `(?:\\d{12}|\\d{4}-\\d{4}-\\d{4})(?!\\d)`,
      'gi'
    ),
    '$1[account]',
  ],
  [/(?<!\d)\d{12}(?=\.dkr\.ecr\.)/g, '[account]'],
  // Google. An id after the word has a digit or `-`, which "project settings" has not
  [
    new RegExp(`(\\bprojects${SLASH})(?:[\\w.:-]*[\\w-](?=${SLASH})|${PROJECT})`, 'gi'),
    '$1[project]',
  ],
  [
    new RegExp(
      `(\\bproject(?:[\\s_-]?(?:number|id))?(?:${GAP}|${COLON}))(?:\\d{6,}(?!\\d| (?:tokens|requests)\\b)|${PROJECT})`,
      'gi'
    ),
    '$1[project]',
  ],
  // OpenAI and compatible ones: an id has digits or capitals, a word has not
  [/\b(org[-_]|proj_)(?:(?=[a-z]*[0-9A-Z])[A-Za-z0-9]{6,}|[a-z]{20,})\b/g, '$1[id]'],
  [/\buser-[A-Za-z0-9]{20,}\b/g, 'user-[id]'],
  // Azure and Anthropic
  [
    new RegExp(
      `(\\b(?:(?:organi[sz]ation|workspace|tenant|subscription|object|client|application)s?` +
        `[\\s_-]?(?:id)?(?: is)?|appid|oid|tid)(?:/|${GAP}))${UUID}`,
      'gi'
    ),
    '$1[id]',
  ],
  [/(?<![\w.+-])[\w.+-]{1,64}@(?:[\w-]{1,63}\.){1,8}[a-z]{2,}\b/gi, '[email]'],
  // Keys, and what is left of one that was shortened: `sk-...wxyz`, `****wxyz`
  [
    /\b(?:sk-(?=[\w-]{0,200}(?:[0-9A-Z]|[a-z]{16}))[\w-]{10,}|AIza[\w-]{20,}|gh[pousr]_\w{16,}|hf_\w{16,}|gsk_\w{16,}|A[KS]IA[A-Z0-9]{12,})/g,
    '[key]',
  ],
  [new RegExp(`\\b${KEY_PREFIX}[\\w-]{0,64}(?:\\*{2,256}|\\.{3}|…)[\\w*-]{0,256}`, 'g'), '[key]'],
  [
    /(\bkey["'`]?(?: provided)?[\s:=("'`]{1,4})[\w-]{1,64}(?:\*{2,256}|\.{3}|…)[\w*-]{1,256}/gi,
    '$1[key]',
  ],
  [/(?<![\w*-])[\w-]{0,64}\*{4,256}[\w*-]{0,256}\w|(?<![\w*-])[\w-]{1,64}\*{4,256}/g, '[key]'],
  // Always the last four characters
  [/(\bkey\b[^.\n]{0,30}\bend(?:ing|s) (?:in|with) ["'`]?)[\w-]{4}(?![\w-])/gi, '$1[key]'],
  // Addresses in a private network, but not a version
  [
    new RegExp(
      `(?<![\\w.]|[vV]ersion )(?:10\\.${OCTET}|192\\.168|172\\.(?:1[6-9]|2\\d|3[01])|169\\.254|` +
        `100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7]))\\.${OCTET}\\.${OCTET}${PORT}(?![\\w]|\\.\\d)`,
      'g'
    ),
    '[address]',
  ],
  [/(?<![\w:])f(?:[cd][0-9a-f]{2}|e[89ab][0-9a-f])(?::[0-9a-f]{0,4}){2,7}(?![\w:])/gi, '[address]'],
  // The user in a URL, and a host that only a private network knows. Without a URL, names such
  // as `config.local` are not taken for a host.
  [/(\b[a-z][a-z0-9+.-]{1,15}:\/\/)[^\s/@"'`]{1,128}@/gi, '$1[name]@'],
  [
    new RegExp(
      `(\\b(?:https?|wss?|grpcs?)://(?:\\[name\\]@)?)(?!localhost\\b)` +
        `(?:[a-z0-9_-]+|(?:[\\w-]{1,63}\\.){1,8}(?:${PRIVATE_DOMAIN}))${PORT}(?![\\w.-]*\\w)`,
      'gi'
    ),
    '$1[host]',
  ],
  [
    new RegExp(
      `(\\b(?:ENOTFOUND|EAI_AGAIN) )(?:[\\w-]+|(?:[\\w-]{1,63}\\.){1,8}(?:${PRIVATE_DOMAIN}))(?![\\w-]|\\.\\w)`,
      'g'
    ),
    '$1[host]',
  ],
  [
    new RegExp(
      `(?<![\\w.-])(?:[a-z0-9_-]{1,63}\\.){1,8}(?:(?:${PRIVATE_DOMAIN}):\\d{1,5}|cluster\\.local|corp|lan|intranet)(?![\\w-]|\\.\\w)`,
      'g'
    ),
    '[host]',
  ],
  // The home folder of the server. In JSON, a `\` is doubled.
  [
    /((?<![\w.])(?:\/mnt\/[a-z])?\/(?:Users|home)\/|\b[A-Z]:\\{1,2}Users\\{1,2})[^/\\\s"'`<>()[\],;:]+/g,
    '$1[name]',
  ],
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
