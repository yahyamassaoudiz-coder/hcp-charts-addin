/**
 * Calculations.js — KPIs computed on the fly from any selected series
 * ===================================================================
 * Applied after the data is fetched and aligned, before the chart is built,
 * in both « Indicateurs clés » and « Catalogue complet ».
 *
 *   yoy      Variation annuelle (%)        same period one year earlier
 *   pop      Variation vs période précédente (%)
 *   diff     Variation annuelle (écart en unités)
 *   base100  Indice base 100 (première période affichée)
 *   share    Part de chaque série dans le total (%)   ≥ 2 series, same unit
 *   ratio    Première série / deuxième série          exactly 2 series
 */

export const CALCULATIONS = [
  { id: "none",    label: "Valeurs publiées" },
  { id: "yoy",     label: "Variation annuelle (%)" },
  { id: "pop",     label: "Variation vs période précédente (%)" },
  { id: "diff",    label: "Variation annuelle (écart)" },
  { id: "base100", label: "Indice base 100" },
  { id: "share",   label: "Part du total (%)" },
  { id: "ratio",   label: "Ratio série 1 / série 2" }
];

const LAG = { annual: 1, quarterly: 4, monthly: 12 };
const ok = (v) => v !== null && v !== undefined && Number.isFinite(v);
const round = (v) => (ok(v) ? Math.round(v * 1000) / 1000 : null);

/** Periods needed before the displayed range for this calculation. */
export function lookback(kind, freq = "annual") {
  if (kind === "yoy" || kind === "diff") return LAG[freq] || 1;
  if (kind === "pop") return 1;
  return 0;
}

/**
 * @param {string} kind
 * @param {{labels: string[], series: {name, unit, data}[]}} input
 * @param {{freq?: string, skip?: number}} opts  skip = leading periods fetched only as look-back
 * @returns {{labels, series, unit: string|null, prefix: string, warnings: string[]}}
 */
export function applyCalculation(kind, { labels, series }, { freq = "annual", skip = 0 } = {}) {
  const warnings = [];
  const cut = (arr) => arr.slice(skip);
  if (!kind || kind === "none") return { labels: cut(labels), series: series.map(s => ({ ...s, data: cut(s.data) })), unit: null, prefix: "", warnings };

  if (kind === "yoy" || kind === "pop" || kind === "diff") {
    const lag = kind === "pop" ? 1 : (LAG[freq] || 1);
    const out = series.map(s => ({
      ...s,
      unit: kind === "diff" ? s.unit : "%",
      data: s.data.map((v, i) => {
        const p = s.data[i - lag];
        if (!ok(v) || !ok(p)) return null;
        if (kind === "diff") return round(v - p);
        return p === 0 ? null : round((v / p - 1) * 100);
      })
    }));
    const res = { labels: cut(labels), series: out.map(s => ({ ...s, data: cut(s.data) })) };
    if (res.series.every(s => s.data.every(v => v === null))) throw new Error("Période trop courte pour calculer une variation : élargissez-la.");
    const prefix = kind === "diff" ? "Variation annuelle" : kind === "pop" ? "Variation vs période précédente" : "Variation annuelle";
    return { ...res, unit: kind === "diff" ? null : "%", prefix, warnings };
  }

  const L = cut(labels), S = series.map(s => ({ ...s, data: cut(s.data) }));

  if (kind === "base100") {
    const out = S.map(s => {
      const i0 = s.data.findIndex(ok);
      const b = i0 >= 0 ? s.data[i0] : null;
      if (i0 > 0) warnings.push(`« ${s.name} » : base 100 = ${L[i0]} (première valeur disponible).`);
      return { ...s, unit: "indice", data: s.data.map(v => (ok(v) && b ? round(v / b * 100) : null)) };
    });
    return { labels: L, series: out, unit: `indice (base 100 = ${L[0]})`, prefix: "Indice base 100", warnings };
  }

  if (kind === "share") {
    if (S.length < 2) throw new Error("« Part du total » nécessite au moins 2 séries.");
    if (new Set(S.map(s => s.unit || "")).size > 1) throw new Error("« Part du total » nécessite des séries de même unité.");
    const out = S.map(s => ({ ...s, unit: "%", data: s.data.map((v, i) => {
      const parts = S.map(x => x.data[i]);
      if (!parts.every(ok)) return null;
      const total = parts.reduce((a, b) => a + b, 0);
      return total ? round(v / total * 100) : null;
    }) }));
    warnings.push("Total = somme des séries sélectionnées.");
    return { labels: L, series: out, unit: "% du total", prefix: "Part du total", warnings };
  }

  if (kind === "ratio") {
    if (S.length !== 2) throw new Error("« Ratio » nécessite exactement 2 séries.");
    const [a, b] = S;
    const same = (a.unit || "") === (b.unit || "");
    const unit = same ? "%" : `${a.unit || "?"} / ${b.unit || "?"}`;
    const data = a.data.map((v, i) => (ok(v) && ok(b.data[i]) && b.data[i] !== 0 ? round(v / b.data[i] * (same ? 100 : 1)) : null));
    return { labels: L, series: [{ name: `${a.name} / ${b.name}`, unit, data }], unit, prefix: "Ratio", warnings };
  }

  throw new Error(`Calcul inconnu : ${kind}`);
}

/** Adjust chart labels for a calculation result. */
export function relabel(allLabels, calc) {
  if (!calc.prefix) return allLabels;
  const unit = calc.unit || allLabels.yAxisTitle || "";
  const subtitle = String(allLabels.subtitle || "").replace(/(^|\s·\s|•\s*)Unité\s*:\s*[^·•]*/i, "").trim();
  return {
    ...allLabels,
    title: `${calc.prefix} — ${allLabels.title}`,
    subtitle: [subtitle, unit ? `Unité : ${unit}` : ""].filter(Boolean).join(" · "),
    hasSubtitle: true,
    yAxisTitle: unit,
    hasYAxis: !!unit
  };
}

export default { CALCULATIONS, applyCalculation, lookback, relabel };
