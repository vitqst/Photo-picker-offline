import { describe, expect, it } from "vitest";
import { readingDay, splitReadingTime } from "./epub-reading-stats";

describe("reading time", () => {
  it("splits a visible reading interval across local midnight", () => {
    const before = new Date(2026, 10, 30, 23, 59, 55);
    const after = new Date(2026, 11, 1, 0, 0, 5);
    expect(readingDay(before)).toBe("2026-11-30");
    expect(splitReadingTime(before.getTime(), after.getTime())).toEqual({
      "2026-11-30": 5000, "2026-12-01": 5000,
    });
  });
});
