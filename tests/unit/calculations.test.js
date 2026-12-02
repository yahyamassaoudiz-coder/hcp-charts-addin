import { describe, it, expect } from "vitest";
import { applyCalculation, lookback, relabel } from "../../src/services/Calculations.js";

const X = { name: "Exportations", unit: "Mrd MAD", data: [100, 110, 121, null, 150] };
const M = { name: "Importations", unit: "Mrd MAD", data: [150, 160, 170, 180, 200] };
const labels = ["2021", "2022", "2023", "2024", "2025"];

describe("calculations", () => {
  it("annual variation uses the look-back period and drops it from the display", () => {
    const r = applyCalculation("yoy", { labels, series: [X] }, { freq: "annual", skip: 1 });
    expect(r.labels).toEqual(["2022", "2023", "2024", "2025"]);
    expect(r.series[0].data).toEqual([10, 10, null, null]);
    expect(r.unit).toBe("%");
  });
  it("quarterly year-on-year compares with the same quarter a year earlier", () => {
    const q = { name: "T", unit: "%", data: [10, 11, 12, 13, 11, 12, 15, 13] };
    expect(lookback("yoy", "quarterly")).toBe(4);
    expect(applyCalculation("yoy", { labels: "abcdefgh".split(""), series: [q] }, { freq: "quarterly", skip: 4 }).series[0].data).toEqual([10, 9.091, 25, 0]);
  });
  it("difference, base 100, share and ratio", () => {
    expect(applyCalculation("diff", { labels, series: [M] }, { skip: 1 }).series[0].data).toEqual([10, 10, 10, 20]);
    expect(applyCalculation("base100", { labels, series: [M] }).series[0].data).toEqual([100, 106.667, 113.333, 120, 133.333]);
    const sh = applyCalculation("share", { labels, series: [X, M] });
    expect(sh.series[0].data[0]).toBe(40);
    expect(sh.series[0].data[3]).toBeNull();
    const ra = applyCalculation("ratio", { labels, series: [X, M] });
    expect(ra.series).toHaveLength(1);
    expect(ra.series[0]).toMatchObject({ name: "Exportations / Importations", unit: "%" });
    expect(ra.series[0].data[1]).toBe(68.75);
  });
  it("refuses impossible combinations with a clear message", () => {
    expect(() => applyCalculation("share", { labels, series: [X] })).toThrow(/2 séries/);
    expect(() => applyCalculation("share", { labels, series: [X, { ...M, unit: "%" }] })).toThrow(/même unité/);
    expect(() => applyCalculation("ratio", { labels, series: [X] })).toThrow(/exactement 2/);
    expect(() => applyCalculation("yoy", { labels: ["2025"], series: [{ ...X, data: [1] }] })).toThrow(/trop courte/);
  });
  it("relabels title and unit", () => {
    const l = relabel({ title: "Exportations", subtitle: "2021–2025 • Unité : Mrd MAD", yAxisTitle: "Mrd MAD" },
      applyCalculation("yoy", { labels, series: [X] }, { skip: 1 }));
    expect(l.title).toBe("Variation annuelle — Exportations");
    expect(l.yAxisTitle).toBe("%");
    expect(l.subtitle).toContain("Unité : %");
    expect(l.subtitle).not.toContain("Mrd MAD");
  });
});
