import { describe, expect, it } from "vitest";
import { hours, practice, taxFor, topics } from "./help";

describe("Tally guide", () => {
  it("carries the entered hours into the next calculation", () => {
    expect(practice(hours, "6")).toMatchObject({total: "$510", changed: false});
    expect(practice(hours, "8")).toMatchObject({total: "$680", changed: true});
    expect(practice(taxFor("8"), "15%")).toMatchObject({total: "$782", clipboard: "782"});
    expect(practice(taxFor("7"), "10")).toMatchObject({total: "$654.50", clipboard: "654.50"});
  });

  it("allows a different answer and a decimal comma", () => {
    expect(practice(hours, "7,5")).toMatchObject({total: "$637.50", changed: true, amount: 7.5});
    expect(practice(taxFor("8"), "0")).toMatchObject({total: "$680", changed: true});
  });

  it.each(["", ".", "  ", "1e2", "1 + 2", "15%", "-4", "0.123", "6\nhello", "<b>"])("keeps %j out of a sheet", raw => {
    expect(practice(hours, raw)).toMatchObject({ready: false, changed: false, total: "", clipboard: ""});
  });

  const answers = [
    ["$225", "$200"], ["28.57%", "33.33%"], ["$80", "$100"],
    ["$171.50", "$220.50"], ["$6", "$9"], ["$60", "$90"],
  ];
  topics.forEach((lesson, i) => {
    it(lesson.name, () => {
      expect(practice(lesson, lesson.initial)).toMatchObject({total: answers[i][0], changed: false});
      const changed = practice(lesson, lesson.suggestion);
      expect(changed).toMatchObject({total: answers[i][1], changed: true, ready: true});
      expect(changed.values).not.toContain("");
    });
  });
  it("rejects impossible times and target margins", () => {
    expect(practice(topics[2], "100").ready).toBe(false);
    for (const raw of ["0", "1.5", "13"]) expect(practice(topics[3], raw).ready).toBe(false);
  });
});
