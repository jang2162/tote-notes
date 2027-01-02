import { describe, expect, it } from "vitest";

import { eachInTurn, moveSummary, trashSummary, untrashSummary } from "./list-actions";

describe("untrashSummary", () => {
  it("says nothing of memos back under their names: the list shows them", () => {
    expect(untrashSummary([["가.md", "가.md"]], 0)).toBeNull();
  });

  it("says the name of one that could not have its own", () => {
    expect(untrashSummary([["가.md", "가 2.md"]], 0)).toBe(
      "이름이 같은 메모가 있어 ‘가 2’ 이름으로 복원했습니다",
    );
    expect(
      untrashSummary(
        [
          ["가.md", "가 2.md"],
          ["나.md", "나.md"],
          ["다.md", "다 2.md"],
        ],
        0,
      ),
    ).toBe("이름이 같은 메모가 있어 2개는 다른 이름으로 복원했습니다");
  });

  it("says when what it was to bring back has left the trash", () => {
    expect(untrashSummary([], 1)).toBe("휴지통에 없어 되돌리지 못했습니다");
    expect(untrashSummary([["가.md", "가.md"]], 2)).toBe("2개는 휴지통에 없어 되돌리지 못했습니다");
  });
});

describe("trashSummary", () => {
  const went = (...files: string[]) => files.map((file) => ({ file }));

  it("names the one that went, and counts several", () => {
    expect(trashSummary(went("장보기.md"), 0)).toEqual({
      text: "‘장보기’ 메모를 휴지통으로 이동했습니다",
      tone: "normal",
    });
    expect(trashSummary(went("가.md", "나.sh"), 0)).toEqual({
      text: "2개를 휴지통으로 이동했습니다",
      tone: "normal",
    });
  });

  it("says what stayed for want of a save, as an error", () => {
    expect(trashSummary(went("가.md"), 1)).toEqual({
      text: "‘가’ 메모를 휴지통으로 이동했습니다. 1개는 저장하지 못해 이동하지 않았습니다.",
      tone: "error",
    });
  });

  it("leaves the status bar to the one that could not be saved, or to nothing", () => {
    expect(trashSummary([], 1)).toBeNull();
    expect(trashSummary([], 0)).toBeNull();
  });
});

describe("moveSummary", () => {
  it("counts what moved and names where", () => {
    expect(moveSummary(["moved", "moved"], "개인")).toEqual({
      text: "2개를 개인으로 이동했습니다",
      tone: "normal",
    });
  });

  it("says how many did not, as an error", () => {
    expect(moveSummary(["moved", "kept", "other"], "회사")).toEqual({
      text: "1개를 회사로 이동했습니다. 1개는 이동하지 못했습니다.",
      tone: "error",
    });
    expect(moveSummary(["kept"], "회사")).toBeNull();
  });
});

describe("eachInTurn", () => {
  it("goes on past one that throws, one at a time, and hands back the first error", async () => {
    const order: string[] = [];
    let running = 0;
    const { results, error } = await eachInTurn(["a", "b", "c"], async (id) => {
      running++;
      expect(running).toBe(1);
      order.push(id);
      await Promise.resolve();
      running--;
      if (id === "b") throw new Error("b failed");
      return id.toUpperCase();
    });
    expect(order).toEqual(["a", "b", "c"]);
    expect(results).toEqual(["A", "C"]);
    expect((error as Error).message).toBe("b failed");
  });
});
