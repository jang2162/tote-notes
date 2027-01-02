import { describe, expect, it } from "vitest";

import type { TrashedInfo } from "../backend/types";
import { trashButtonTitle } from "./trash-button";
import { deletedLabel, leftLabel, trashView } from "./trash-list";

const item = (id: string, deletedMs: number, file = `${id}.md`): TrashedInfo => ({
  id,
  file,
  deletedMs,
  autoTitle: false,
  kind: "text",
});

describe("trashView", () => {
  it("trash list shows newest first, says when empty and disables 비우기", () => {
    const full = trashView([item("a", 1), item("c", 3), item("b", 2)]);
    expect(full.rows.map((row) => row.id)).toEqual(["c", "b", "a"]);
    expect(full).toMatchObject({ heading: "휴지통 3", none: null, canEmpty: true });
    expect(full.rows[0]).toMatchObject({ stem: "c", ext: "md", file: "c.md" });

    const empty = trashView([]);
    expect(empty).toEqual({
      rows: [],
      heading: "휴지통",
      none: "휴지통이 비어 있습니다",
      canEmpty: false,
    });
  });

  it("names a row as the memo list does: the name, the extension apart", () => {
    const [noExt, dotted] = trashView([item("a", 2, "README"), item("b", 1, "회의.록.txt")]).rows;
    expect(noExt).toMatchObject({ stem: "README", ext: "" });
    expect(dotted).toMatchObject({ stem: "회의.록", ext: "txt" });
  });
});

describe("deletedLabel", () => {
  it("is the local date and time to the minute", () => {
    expect(deletedLabel(new Date(2026, 10, 1, 9, 5, 59).getTime())).toBe("2026-11-01 09:05");
    expect(deletedLabel(new Date(2026, 0, 31, 23, 0).getTime())).toBe("2026-01-31 23:00");
  });
});

describe("leftLabel", () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const left = (gone: number, days: number | null) => leftLabel(1000, days, 1000 + gone);

  it("is how many whole days the memo is still there", () => {
    expect(left(0, 60)).toBe("60일 뒤 영구 삭제");
    expect(left(DAY, 60)).toBe("59일 뒤 영구 삭제");
    // Two days on it is gone: not said to be there.
    expect(left(58.5 * DAY, 60)).toBe("1일 뒤 영구 삭제");
  });

  it("is soon on the last day, and when the time is up already", () => {
    expect(left(59.5 * DAY, 60)).toBe("곧 영구 삭제");
    expect(left(90 * DAY, 60)).toBe("곧 영구 삭제");
  });

  it("is nothing while the trash is not emptied by itself", () => {
    expect(left(DAY, null)).toBeNull();
  });
});

describe("trashButtonTitle", () => {
  it("counts what the trash holds", () => {
    expect(trashButtonTitle(0)).toBe("휴지통 (0개)");
    expect(trashButtonTitle(12)).toBe("휴지통 (12개)");
  });
});
