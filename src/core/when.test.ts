import { describe, expect, it } from "vitest";

import { clockLabel, snapshotTime } from "./when";

const at = (...parts: [number, number, number, number?, number?]) =>
  new Date(parts[0], parts[1] - 1, parts[2], parts[3] ?? 0, parts[4] ?? 0).getTime();
const now = at(2027, 3, 12, 14, 30);

describe("clockLabel", () => {
  it("names today and yesterday by the calendar, not by hours gone", () => {
    expect(clockLabel(at(2027, 3, 12, 9, 0), now)).toBe("오늘 09:00");
    expect(clockLabel(at(2027, 3, 11, 23, 59), at(2027, 3, 12, 0, 1))).toBe("어제 23:59");
    expect(clockLabel(at(2027, 3, 11, 0, 5), now)).toBe("어제 00:05");
  });

  it("is a date before that, with the year when it is not this one", () => {
    expect(clockLabel(at(2027, 3, 7, 14, 10), now)).toBe("3월 7일 14:10");
    expect(clockLabel(at(2026, 12, 31, 8, 3), now)).toBe("2026년 12월 31일 08:03");
    expect(clockLabel(at(2026, 12, 31, 8, 3), at(2027, 1, 1, 9))).toBe("어제 08:03");
  });

  it("does not call a time to come today's: a clock set back since", () => {
    expect(clockLabel(at(2027, 3, 13, 9, 0), now)).toBe("3월 13일 09:00");
  });
});

describe("snapshotTime", () => {
  it("is the local time the folder is named after, or null for another name", () => {
    expect(snapshotTime("20270311-181059")).toBe(new Date(2027, 2, 11, 18, 10, 59).getTime());
    expect(snapshotTime("어제")).toBeNull();
  });
});
