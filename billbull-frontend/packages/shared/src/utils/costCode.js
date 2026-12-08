/**
 * Cost code: writing an item's cost with the shop's letter cipher so staff can read it on a
 * selling screen and a customer looking at the same screen cannot.
 *
 * The key is ten distinct letters for the digits 1,2,…,9,0 — e.g. NEWBODHURQ means
 * N=1 E=2 W=3 B=4 O=5 D=6 H=7 U=8 R=9 Q=0, so 125 → "NEO" and 12.50 → "NE.OQ".
 * Optionally a constant prefix/suffix wraps every code (so a 2-letter code is not read as a
 * 2-digit price) and a letter outside the key replaces the "." (prefix Z, suffix A, mark X:
 * 12.50 → "ZNEXOQA").
 * The format lives in Sales Settings (costCodeKey / costCodePrefix / costCodeSuffix /
 * costCodeDecimalMark) and is shared by every POS branch.
 *
 * Display only. Stored costs, COGS, reports and prints always use the real amount.
 */

export const COST_DISPLAY_MODES = Object.freeze({
  NORMAL: 'NORMAL',
  COST_CODE: 'COST_CODE',
  HIDDEN: 'HIDDEN',
});

/** Longest prefix / suffix a shop may set. Mirrors backend CostDisplayMode.AFFIX_MAX. */
export const COST_CODE_AFFIX_MAX = 3;

/** Upper-cased, trimmed key; '' when blank. */
export const normaliseCostCodeKey = (key) => String(key ?? '').trim().toUpperCase();

/** The problem with a key, or null when it is usable. Mirrors backend CostDisplayMode.validateKey. */
export const validateCostCodeKey = (rawKey) => {
  const key = normaliseCostCodeKey(rawKey);
  if (!key) return 'Enter the 10-letter cost code (one letter for each digit 1-9 and 0).';
  if (key.length !== 10) return 'The cost code must have exactly 10 letters (for the digits 1-9 and 0).';
  if (!/^[A-Z]+$/.test(key)) return 'The cost code may contain only the letters A-Z.';
  const seen = new Set();
  for (const c of key) {
    if (seen.has(c)) return `Each letter may appear only once in the cost code ('${c}' repeats).`;
    seen.add(c);
  }
  return null;
};

/**
 * The full format `{ key, prefix, suffix, decimalMark }`, normalised (upper-cased, trimmed,
 * '' when blank). Accepts a bare key string — the original shape: no prefix/suffix and "."
 * as the decimal mark — or a format object.
 */
export const normaliseCostCodeFormat = (keyOrFormat) => {
  if (keyOrFormat && typeof keyOrFormat === 'object') {
    return {
      key: normaliseCostCodeKey(keyOrFormat.key),
      prefix: normaliseCostCodeKey(keyOrFormat.prefix),
      suffix: normaliseCostCodeKey(keyOrFormat.suffix),
      decimalMark: normaliseCostCodeKey(keyOrFormat.decimalMark),
    };
  }
  return { key: normaliseCostCodeKey(keyOrFormat), prefix: '', suffix: '', decimalMark: '' };
};

/** The cost code format carried on a Sales Settings / POS Settings object. */
export const costCodeFormatFrom = (settings) => normaliseCostCodeFormat({
  key: settings?.costCodeKey,
  prefix: settings?.costCodePrefix,
  suffix: settings?.costCodeSuffix,
  decimalMark: settings?.costCodeDecimalMark,
});

/**
 * The problem with a key or format, or null when it is usable. Mirrors backend
 * CostDisplayMode.validateFormat: prefix/suffix up to 3 letters A-Z (any letters — they sit at
 * fixed positions, so they never clash with the digits); the decimal mark one letter that is
 * NOT in the key, otherwise it could not be told apart from a digit.
 */
export const validateCostCodeFormat = (keyOrFormat) => {
  const f = normaliseCostCodeFormat(keyOrFormat);
  const keyProblem = validateCostCodeKey(f.key);
  if (keyProblem) return keyProblem;
  for (const [label, value] of [['prefix', f.prefix], ['suffix', f.suffix]]) {
    if (value.length > COST_CODE_AFFIX_MAX) return `The cost code ${label} may have at most ${COST_CODE_AFFIX_MAX} letters.`;
    if (value && !/^[A-Z]+$/.test(value)) return `The cost code ${label} may contain only the letters A-Z.`;
  }
  if (f.decimalMark) {
    if (!/^[A-Z]$/.test(f.decimalMark)) return 'The decimal mark must be a single letter A-Z.';
    if (f.key.includes(f.decimalMark)) {
      return `The decimal mark '${f.decimalMark}' is already a digit in the cost code; pick a letter that is not in the key.`;
    }
  }
  return null;
};

/** True when the key (and, for a format object, its prefix/suffix/decimal mark) is usable. */
export const isValidCostCodeKey = (keyOrFormat) => validateCostCodeFormat(keyOrFormat) === null;

/** Letter for one digit character: key[0] is 1 … key[8] is 9, key[9] is 0. */
const letterFor = (key, digitChar) => {
  const d = Number(digitChar);
  return key[d === 0 ? 9 : d - 1];
};

/**
 * Encodes a cost. Two decimals, with ".00" dropped: 125 → "NEO", 12.5 → "NE.OQ"; with prefix
 * Z, suffix A and decimal mark X, 12.5 → "ZNEXOQA" and 125 → "ZNEOA". A negative (a negative
 * profit) gets a leading "-". Returns '' for a missing/non-numeric value or an invalid format.
 */
export const encodeCostCode = (value, keyOrFormat) => {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const f = normaliseCostCodeFormat(keyOrFormat);
  if (!isValidCostCodeKey(f)) return '';
  const [intPart, frac] = Math.abs(n).toFixed(2).split('.');
  const encode = (digits) => [...digits].map((c) => letterFor(f.key, c)).join('');
  const mark = f.decimalMark || '.';
  const digits = frac === '00' ? encode(intPart) : `${encode(intPart)}${mark}${encode(frac)}`;
  const body = `${f.prefix}${digits}${f.suffix}`;
  return n < 0 ? `-${body}` : body;
};

/** Reverses {@link encodeCostCode}; NaN when the code does not fit the key/format. */
export const decodeCostCode = (code, keyOrFormat) => {
  const f = normaliseCostCodeFormat(keyOrFormat);
  if (!isValidCostCodeKey(f)) return NaN;
  let text = String(code ?? '').trim().toUpperCase();
  let sign = '';
  if (text.startsWith('-')) { sign = '-'; text = text.slice(1); }
  if (text.length < f.prefix.length + f.suffix.length + 1) return NaN;
  if (!text.startsWith(f.prefix) || !text.endsWith(f.suffix)) return NaN;
  text = text.slice(f.prefix.length, text.length - f.suffix.length);
  const mark = f.decimalMark || '.';
  let out = sign;
  for (const c of text) {
    if (c === mark) { out += '.'; continue; }
    const idx = f.key.indexOf(c);
    if (idx < 0) return NaN;
    out += idx === 9 ? '0' : String(idx + 1);
  }
  const n = Number(out);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * The mode a screen should actually use. COST_CODE without a usable key falls back to HIDDEN,
 * never to NORMAL: a shop that asked for coded costs must not see them appear in plain figures
 * because the key was cleared.
 */
export const resolveCostDisplayMode = (mode, keyOrFormat, fallback = COST_DISPLAY_MODES.NORMAL) => {
  const m = String(mode || '').toUpperCase();
  if (m === COST_DISPLAY_MODES.COST_CODE) {
    return isValidCostCodeKey(keyOrFormat) ? COST_DISPLAY_MODES.COST_CODE : COST_DISPLAY_MODES.HIDDEN;
  }
  if (m === COST_DISPLAY_MODES.NORMAL || m === COST_DISPLAY_MODES.HIDDEN) return m;
  return fallback;
};

/**
 * `{ mode, key, format }` for a screen: `key` is the bare 10-letter key, `format` the full
 * format (key + prefix/suffix/decimal mark) that codes must be written with.
 */
const costDisplayFrom = (settings, fallback) => {
  const format = costCodeFormatFrom(settings);
  return { mode: resolveCostDisplayMode(settings?.costDisplayMode, format, fallback), key: format.key, format };
};

/** Sales module (back office) cost display from the Sales Settings object. Default NORMAL. */
export const salesCostDisplay = (salesSettings) => costDisplayFrom(salesSettings, COST_DISPLAY_MODES.NORMAL);

/** POS cost display from the branch POS settings (format stamped on by the backend). Default HIDDEN. */
export const posCostDisplay = (posSettings) => costDisplayFrom(posSettings, COST_DISPLAY_MODES.HIDDEN);
