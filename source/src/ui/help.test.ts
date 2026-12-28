import { describe, expect, it } from "vitest";
import { lessons, practiceLines } from "./help";

describe("Tally guide", () => {
  const examples = [
    ["$510", "$680"], ["$391", "$575"], ["28.57%", "33.33%"],
    ["100", "80"], ["$171.50", "$220.50"], ["$60", "$90"],
  ];
  lessons.forEach((lesson, index) => {
    it(lesson.name, () => {
      for (const changed of [false, true]) {
        const rows = practiceLines(index, changed);
        const values = rows.map(r => r.result);
        expect(values).not.toContain("?");
        expect(values).toContain(examples[index][Number(changed)]);
      }
    });
  });
});
