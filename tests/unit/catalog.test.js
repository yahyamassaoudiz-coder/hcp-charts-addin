import { describe, it, expect } from "vitest";
import { parsePeriod, dominantFrequency } from "../../src/utils/periods.js";
import { buildCube, parseMetadata, themeOf } from "../../scripts/build-catalog.js";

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
  });
});
