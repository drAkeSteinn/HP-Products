/**
 * Temporadas (seasons) — dynamic dropdown options for the "Temporada" field.
 *
 * HP retail calendar, 3 seasons per year with FIXED date ranges:
 *  - SPRING : 1 de enero      → 30 de abril
 *  - BTS    : 1 de mayo       → 30 de septiembre  (Back To School)
 *  - XMAS   : 1 de octubre    → 31 de diciembre
 *
 * The dropdown always covers a 3-YEAR rolling window ending on the current
 * year: [currentYear - 2, currentYear - 1, currentYear].
 * Example — in 2027 the options are SPRING/BTS/XMAS of 2025, 2026 and 2027.
 * Because it is computed from the system clock it rolls forward automatically
 * every year without any code change.
 */

export type SeasonKey = 'SPRING' | 'BTS' | 'XMAS';

export interface SeasonOption {
  /** Stored value, e.g. "BTS 2025". */
  value: string;
  season: SeasonKey;
  year: number;
  /** Human-readable fixed range, e.g. "1 de mayo – 30 de septiembre de 2025". */
  rangeLabel: string;
}

const SEASON_RANGES: ReadonlyArray<{
  key: SeasonKey;
  start: string;
  end: string;
}> = [
  { key: 'SPRING', start: '1 de enero', end: '30 de abril' },
  { key: 'BTS', start: '1 de mayo', end: '30 de septiembre' },
  { key: 'XMAS', start: '1 de octubre', end: '31 de diciembre' },
];

/** How many years the rolling window covers (always ends on the current year). */
const WINDOW_YEARS = 3;

/**
 * Build the season options for the rolling window.
 * Ordered oldest → newest so the list reads like the calendar
 * (SPRING 2023, BTS 2023, XMAS 2023, SPRING 2024, …).
 */
export function getSeasonOptions(now: Date = new Date()): SeasonOption[] {
  const currentYear = now.getFullYear();
  const years: number[] = [];
  for (let y = currentYear - (WINDOW_YEARS - 1); y <= currentYear; y++) years.push(y);

  const out: SeasonOption[] = [];
  for (const year of years) {
    for (const s of SEASON_RANGES) {
      out.push({
        value: `${s.key} ${year}`,
        season: s.key,
        year,
        rangeLabel: `${s.start} – ${s.end} de ${year}`,
      });
    }
  }
  return out;
}

/** Season ranges only (no year) — handy for hints/tooltips. */
export function getSeasonRanges(): string {
  return SEASON_RANGES.map((s) => `${s.key}: ${s.start} – ${s.end}`).join(' · ');
}
