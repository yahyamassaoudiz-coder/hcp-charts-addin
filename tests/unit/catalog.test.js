import { describe, it, expect } from "vitest";
import { parsePeriod, dominantFrequency } from "../../src/utils/periods.js";
import { buildCube, parseMetadata, themeOf, keywordsOf } from "../../scripts/build-catalog.js";
import { seriesFromSelection, labelsFor, fold } from "../../src/taskpane/catalog.js";

describe("periods", () => {
  it("parses annual, quarterly and French monthly headers into sortable keys", () => {
    expect(parsePeriod("2024")).toMatchObject({ key: "2024", freq: "annual" });
    expect(parsePeriod("T3-2025")).toMatchObject({ key: "2025-Q3", label: "T3 2025", freq: "quarterly" });
    expect(parsePeriod("Août-2026")).toMatchObject({ key: "2026-08", freq: "monthly" });
    expect(parsePeriod("Juill-2026").key).toBe("2026-07");
    expect(parsePeriod("Déc-2020").key).toBe("2020-12");
    expect(parsePeriod("Sept-2020").key).toBe("2020-09");
    expect(parsePeriod("Févr-2021").key).toBe("2021-02");
    expect(parsePeriod("Région")).toBeNull();
    expect(dominantFrequency([parsePeriod("T1-2024"), parsePeriod("T2-2024")])).toBe("quarterly");
  });
});

describe("catalog cube", () => {
  const matrix = [
    ["Taux de chômage selon le diplôme et le sexe"],
    [],
    ["Type diplôme", "Sexe", "T2-2025", "T1-2025", "T4-2024"],
    ["Sans diplôme", "Total", "5,1", "5,4", "5,0"],
    ["Sans diplôme", "Femmes", "2,1", "2,0", "-"],
    ["Ensemble", "Total", "12,8", "13,7", "13,3"],
    ["Ensemble", "Hommes", null, null, null]
  ];
  it("detects dimensions, sorts periods, parses values and picks totals as defaults", () => {
    const c = buildCube(matrix);
    expect(c.freq).toBe("quarterly");
    expect(c.periods.map(p => p.key)).toEqual(["2024-Q4", "2025-Q1", "2025-Q2"]);
    expect(c.dims.map(d => d.name)).toEqual(["Type diplôme", "Sexe"]);
    expect(c.dims[0].default).toBe("Ensemble");
    expect(c.dims[1].default).toBe("Total");
    expect(c.rows).toHaveLength(3);                       // all-empty row dropped
    expect(c.rows[0].v).toEqual([5.0, 5.4, 5.1]);
    expect(c.rows[1].v).toEqual([null, 2.0, 2.1]);
  });
  it("reads metadata and assigns themes", () => {
    expect(parseMetadata([["L'indicateur", "X"], ["Définition", "Def"], ["Périodicité", "Annuelle"], ["Unité", "%"], ["Source", "Enquête Emploi"]]))
      .toEqual({ title: "X", definition: "Def", periodicity: "Annuelle", unit: "%", source: "Enquête Emploi" });
    expect(themeOf("Indice des prix à la consommation")).toBe("Prix");
    expect(themeOf("Taux de chômage par région")).toBe("Emploi et chômage");
    expect(themeOf("Exportations à prix courants")).toBe("Commerce extérieur");
    expect(themeOf("Produit intérieur brut par secteur d’activité à prix courants")).toBe("Comptes nationaux");
    expect(themeOf("Taux d'activité selon les tranches d'âge")).toBe("Emploi et chômage");
  });
});

describe("catalog selection", () => {
  const doc = {
    id: "data_i3287", title: "Taux de chômage par sexe et région (Annuelle)", meta: { unit: "%", source: "Enquête Emploi" }, freq: "annual",
    periods: [{ key: "2023", label: "2023" }, { key: "2024", label: "2024" }, { key: "2025", label: "2025" }],
    dims: [{ name: "Région", values: ["Ensemble", "Oriental"] }, { name: "Sexe", values: ["Total", "Féminin"] }],
    rows: [{ d: [0, 0], v: [13, 13.3, 13] }, { d: [1, 0], v: [21, 21.5, 22.1] }, { d: [1, 1], v: [null, null, null] }]
  };
  it("one series per ticked combination, named by the dimensions that vary", () => {
    const r = seriesFromSelection(doc, [new Set([0, 1]), new Set([0])], 1, 2);
    expect(r.labels).toEqual(["2024", "2025"]);
    expect(r.series.map(s => [s.name, s.data])).toEqual([["Ensemble", [13.3, 13]], ["Oriental", [21.5, 22.1]]]);
    expect(seriesFromSelection(doc, [new Set([1]), new Set([1])], 0, 2).series).toHaveLength(0);   // empty row dropped
  });
  it("labels carry fixed dimensions, period, unit and source", () => {
    const l = labelsFor(doc, [new Set([0, 1]), new Set([0])], 0, 2);
    expect(l.title).toBe("Taux de chômage par sexe et région");
    expect(l.subtitle).toBe("Sexe : Total · 2023 – 2025 · Unité : %");
    expect(l.sourceNote).toBe("Source : HCP — data.gov.ma (Enquête Emploi)");
  });
  it("search is accent-insensitive and knows acronyms", () => {
    expect(fold("Chômage, l’âge")).toBe("chomage l age");
    expect(keywordsOf("Produit intérieur brut aux prix courants")).toContain("pib");
  });
});

describe("BDS (bds.hcp.ma) conversion", async () => {
  const { cubeFromBds, flattenTree } = await import("../../scripts/build-bds.js");
  const ind = {
    code: "I1", label: "Taux de chômage", metaData: { unit: "%", frequency: "T", source: "Enquête Emploi", definitionFr: "ND" },
    periods: ["2025T2", "2025T1", "2024T4"],
    dimensions: [
      { id: 2, rank: 2, label: "Sexe", modalites: [{ id: 21, rank: 2, label: "Femmes", total: false }, { id: 20, rank: 1, label: "Total", total: true }] },
      { id: 1, rank: 1, label: "Milieu", modalites: [{ id: 10, rank: 1, label: "Urbain", total: false }, { id: 11, rank: 2, label: "National", total: true }] }
    ],
    data: { "11.20_2025T2": { value: "12.8" }, "11.20_2025T1": { value: "13,7" }, "11.20_2024T4": { value: "13.3" },
            "10.21_2025T2": { value: "ND" }, "10.21_2025T1": { value: null }, "99.20_2025T1": { value: "1" } }
  };
  it("sorts dimensions/values by rank, periods chronologically, decodes keyed values", () => {
    const c = cubeFromBds(ind);
    expect(c.freq).toBe("quarterly");
    expect(c.periods.map(p => p.key)).toEqual(["2024-Q4", "2025-Q1", "2025-Q2"]);
    expect(c.dims).toEqual([{ name: "Milieu", values: ["Urbain", "National"], default: "National" }, { name: "Sexe", values: ["Total", "Femmes"], default: "Total" }]);
    expect(c.rows).toEqual([{ d: [1, 0], v: [13.3, 13.7, 12.8] }]);    // empty row and unknown id dropped
    expect(c.meta).toMatchObject({ unit: "%", source: "Enquête Emploi", definition: undefined });
  });
  it("flattens the theme tree", () => {
    expect(flattenTree([{ label: "Economie", subjects: [{ label: "Prix", subSubjects: [{ label: "IPC", indicators: [{ code: "I9", label: "IPC" }] }] }] }]))
      .toEqual([{ code: "I9", label: "IPC", theme: "Economie", subject: "Prix", subSubject: "IPC" }]);
  });
});

describe("BDS edge cases", async () => {
  const { cubeFromBds } = await import("../../scripts/build-bds.js");
  const { parsePeriod } = await import("../../src/utils/periods.js");
  it("indicators without dimensions (keys are bare periods)", () => {
    const c = cubeFromBds({ metaData: { frequency: "AS" }, periods: ["2008", "2007"], dimensions: [],
      data: { "2007": { value: "647532" }, "2008": { value: "716959" } } });
    expect(c.dims).toEqual([]);
    expect(c.rows).toEqual([{ d: [], v: [647532, 716959] }]);
  });
  it("value keys in a different order than dimension ranks", () => {
    const c = cubeFromBds({ metaData: { frequency: "AS" }, periods: ["2017"],
      dimensions: [{ id: 1, rank: 1, label: "Région", modalites: [{ id: 109, rank: 1, label: "Oriental" }] },
                   { id: 2, rank: 2, label: "Sexe", modalites: [{ id: 20, rank: 1, label: "Total", total: true }] }],
      data: { "20.109_2017": { value: "72.7" } } });
    expect(c.rows).toEqual([{ d: [0, 0], v: [72.7] }]);
  });
  it("crop/school years and projection decades", () => {
    expect(parsePeriod("2014-2015")).toMatchObject({ key: "2014-2015", freq: "annual", year: 2014 });
    expect(parsePeriod("2040-2050")).toMatchObject({ freq: "multiyear" });
    expect(parsePeriod("2015-2014")).toBeNull();
  });
});
