package com.billbull.backend.sales.settings;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * How an item's cost is shown on the selling screens (Sales module documents and the POS till).
 * Display only: stored costs, COGS, reports and prints are never affected.
 *
 * NORMAL    – the cost amount as it is.
 * COST_CODE – the amount written with the tenant's letter cipher ({@code SalesSettings.costCodeKey}),
 *             so staff can read it and a customer looking at the screen cannot.
 * HIDDEN    – no cost shown. POS only (it is the till's default, matching what it did before).
 */
public enum CostDisplayMode {
    NORMAL,
    COST_CODE,
    HIDDEN;

    /** Null/blank/unknown values resolve to {@code fallback}. */
    public static CostDisplayMode resolve(String value, CostDisplayMode fallback) {
        if (value == null || value.isBlank()) return fallback;
        try {
            return valueOf(value.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            return fallback;
        }
    }

    /** Upper-cased, trimmed key, or null when blank. */
    public static String normaliseKey(String key) {
        if (key == null) return null;
        String k = key.trim().toUpperCase(Locale.ROOT);
        return k.isEmpty() ? null : k;
    }

    /**
     * A cost code key is exactly ten distinct letters A–Z, one for each digit 1,2,…,9,0.
     * Returns the problem, or null when the key is usable.
     */
    public static String validateKey(String key) {
        if (key == null) return "Enter the 10-letter cost code (one letter for each digit 1-9 and 0).";
        if (key.length() != 10) return "The cost code must have exactly 10 letters (for the digits 1-9 and 0).";
        Set<Character> seen = new HashSet<>();
        for (char c : key.toCharArray()) {
            if (c < 'A' || c > 'Z') return "The cost code may contain only the letters A-Z.";
            if (!seen.add(c)) return "Each letter may appear only once in the cost code ('" + c + "' repeats).";
        }
        return null;
    }

    /** Longest cost code prefix / suffix. Mirrors the frontend COST_CODE_AFFIX_MAX. */
    public static final int AFFIX_MAX = 3;

    /**
     * Validates the whole format (V164): the key, plus an optional prefix and suffix (up to
     * {@link #AFFIX_MAX} letters A–Z, any letters, since they sit at fixed positions) and an
     * optional decimal mark (one letter A–Z that is not in the key, so it cannot be mistaken
     * for a digit). Expects normalised values (see {@link #normaliseKey}). Returns the problem,
     * or null when usable. Mirrors the frontend validateCostCodeFormat.
     */
    public static String validateFormat(String key, String prefix, String suffix, String decimalMark) {
        String keyProblem = validateKey(key);
        if (keyProblem != null) return keyProblem;
        String affixProblem = validateAffix("prefix", prefix);
        if (affixProblem != null) return affixProblem;
        affixProblem = validateAffix("suffix", suffix);
        if (affixProblem != null) return affixProblem;
        if (decimalMark != null) {
            if (decimalMark.length() != 1 || decimalMark.charAt(0) < 'A' || decimalMark.charAt(0) > 'Z') {
                return "The decimal mark must be a single letter A-Z.";
            }
            if (key.indexOf(decimalMark.charAt(0)) >= 0) {
                return "The decimal mark '" + decimalMark + "' is already a digit in the cost code; "
                        + "pick a letter that is not in the key.";
            }
        }
        return null;
    }

    private static String validateAffix(String label, String value) {
        if (value == null) return null;
        if (value.length() > AFFIX_MAX) {
            return "The cost code " + label + " may have at most " + AFFIX_MAX + " letters.";
        }
        for (char c : value.toCharArray()) {
            if (c < 'A' || c > 'Z') return "The cost code " + label + " may contain only the letters A-Z.";
        }
        return null;
    }
}
