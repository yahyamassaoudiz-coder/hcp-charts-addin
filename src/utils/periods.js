/**
 * periods.js — HCP period headers -> sortable periods
 * ===================================================
 * HCP files put one period per column, in three notations:
 *   "2024"        annual
 *   "T3-2025"     quarterly (trimestre)
 *   "Août-2026"   monthly (French abbreviations, with or without accents/dots)
 * parsePeriod returns { key, label, freq, year } where `key` sorts correctly
 * across all three ("2024", "2025-Q3", "2026-08"), or null for anything else.
 */

const MONTHS = {
  janv: 1, jan: 1, janvier: 1,
  fevr: 2, fev: 2, fevrier: 2, feb: 2,
  mars: 3, mar: 3,
  avr: 4, avril: 4, apr: 4,
  mai: 5, may: 5,
  juin: 6, jun: 6,
  juil: 7, juill: 7, juillet: 7, jul: 7,
  aout: 8, aou: 8, aug: 8,
  sept: 9, sep: 9, septembre: 9,
  oct: 10, octobre: 10,
  nov: 11, novembre: 11,
  dec: 12, decembre: 12
};
const MONTH_LABELS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

const strip = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export function parsePeriod(header) {
  if (header === null || header === undefined) return null;
  const raw = String(header).trim();
  let m;
  if ((m = /^(19|20)\d{2}$/.exec(raw))) {
    const y = +raw;
    return { key: raw, label: raw, freq: "annual", year: y };
  }
  // year ranges: crop/school years "2014-2015", projection decades "2040-2050"
  if ((m = /^((?:19|20)\d{2})\s*[-/]\s*((?:19|20)\d{2})$/.exec(raw)) && +m[2] > +m[1]) {
    const a = +m[1], b = +m[2];
    return { key: `${a}-${b}`, label: `${a}-${b}`, freq: b - a === 1 ? "annual" : "multiyear", year: a };
  }
  // BDS API notation: 2025T4, 2026M10, 2025S1
  if ((m = /^((?:19|20)\d{2})T([1-4])$/.exec(raw))) return { key: `${m[1]}-Q${m[2]}`, label: `T${m[2]} ${m[1]}`, freq: "quarterly", year: +m[1] };
  if ((m = /^((?:19|20)\d{2})M(1[0-2]|0?[1-9])$/.exec(raw))) {
    const mo = +m[2];
    return { key: `${m[1]}-${String(mo).padStart(2, "0")}`, label: `${MONTH_LABELS[mo - 1]} ${m[1]}`, freq: "monthly", year: +m[1] };
  }
  if ((m = /^((?:19|20)\d{2})S([12])$/.exec(raw))) return { key: `${m[1]}-H${m[2]}`, label: `S${m[2]} ${m[1]}`, freq: "semiannual", year: +m[1] };
  if ((m = /^T\s*([1-4])\s*[-/ ]\s*((?:19|20)\d{2})$/i.exec(raw)) || (m = /^((?:19|20)\d{2})\s*[-/ ]?\s*T\s*([1-4])$/i.exec(raw))) {
    const [q, y] = /^T/i.test(raw) ? [+m[1], +m[2]] : [+m[2], +m[1]];
    return { key: `${y}-Q${q}`, label: `T${q} ${y}`, freq: "quarterly", year: y };
  }
  if ((m = /^([A-Za-zÀ-ÿ.]+)\s*[-/ ]\s*((?:19|20)\d{2})$/.exec(raw))) {
    const mo = MONTHS[strip(m[1]).replace(/\.$/, "")];
    if (mo) {
      const y = +m[2];
      return { key: `${y}-${String(mo).padStart(2, "0")}`, label: `${MONTH_LABELS[mo - 1]} ${y}`, freq: "monthly", year: y };
    }
  }
  return null;
}

/** Frequency of a set of parsed periods (the most common one). */
export function dominantFrequency(periods) {
  const c = {};
  for (const p of periods) c[p.freq] = (c[p.freq] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

export const FREQ_LABELS = { annual: "Annuelle", semiannual: "Semestrielle", quarterly: "Trimestrielle", monthly: "Mensuelle", multiyear: "Pluriannuelle" };

export default { parsePeriod, dominantFrequency, FREQ_LABELS };
