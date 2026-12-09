package com.billbull.backend.sales.settings;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CostDisplayModeTest {

    @Test
    void acceptsTenDistinctLetters() {
        assertThat(CostDisplayMode.validateKey("NEWBODHURQ")).isNull();
    }

    @Test
    void rejectsMissingShortNonLetterAndRepeatedKeys() {
        assertThat(CostDisplayMode.validateKey(null)).contains("10-letter");
        assertThat(CostDisplayMode.validateKey("NEWBOD")).contains("exactly 10");
        assertThat(CostDisplayMode.validateKey("NEWBODHUR1")).contains("only the letters");
        assertThat(CostDisplayMode.validateKey("NEWBODHURN")).contains("'N' repeats");
    }

    @Test
    void normalisesKeysAndResolvesModes() {
        assertThat(CostDisplayMode.normaliseKey(" newbodhurq ")).isEqualTo("NEWBODHURQ");
        assertThat(CostDisplayMode.normaliseKey("  ")).isNull();
        assertThat(CostDisplayMode.resolve("cost_code", CostDisplayMode.HIDDEN)).isEqualTo(CostDisplayMode.COST_CODE);
        assertThat(CostDisplayMode.resolve(null, CostDisplayMode.HIDDEN)).isEqualTo(CostDisplayMode.HIDDEN);
        assertThat(CostDisplayMode.resolve("bogus", CostDisplayMode.HIDDEN)).isEqualTo(CostDisplayMode.HIDDEN);
    }

    @Test
    void salesSettingsNeverStoresHiddenAndUpperCasesTheKey() {
        SalesSettings s = new SalesSettings();
        assertThat(s.getCostDisplayMode()).isEqualTo(CostDisplayMode.NORMAL);
        s.setCostDisplayMode(CostDisplayMode.HIDDEN);
        assertThat(s.getCostDisplayMode()).isEqualTo(CostDisplayMode.NORMAL);
        s.setCostCodeKey("newbodhurq");
        assertThat(s.getCostCodeKey()).isEqualTo("NEWBODHURQ");
    }

    @Test
    void formatAcceptsOptionalAffixesAndADecimalMarkOutsideTheKey() {
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", null, null, null)).isNull();
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", "Z", "A", "X")).isNull();
        // Affixes may reuse key letters: they sit at fixed positions.
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", "ZR", "NEW", null)).isNull();
    }

    @Test
    void formatRejectsBadAffixesAndADecimalMarkInTheKey() {
        assertThat(CostDisplayMode.validateFormat(null, "Z", null, null)).contains("10-letter");
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", "ZZZZ", null, null)).contains("prefix may have at most 3");
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", null, "A1", null)).contains("suffix may contain only");
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", null, null, "D")).contains("'D' is already a digit");
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", null, null, "XY")).contains("single letter");
        assertThat(CostDisplayMode.validateFormat("NEWBODHURQ", null, null, ".")).contains("single letter");
    }
}
