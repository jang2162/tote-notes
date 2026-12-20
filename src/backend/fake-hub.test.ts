import { afterEach, describe, expect, it, vi } from "vitest";

import { parseSessionFile } from "../core/session";
import { defaultFakeData } from "./fake";
import { FakeHub, LOST_SAVE, until, type HubEvent } from "./fake-hub";

const layout = (memoId: string) => ({
  layout: { tabs: [{ kind: "memo", memoId }], activeTab: 0 },
  focusedPane: 0,
});

const memoIds = (session: string | null) =>
  parseSessionFile(session).windows.map((window) =>
    "tabs" in window.layout
      ? window.layout.tabs.map((tab) => tab.kind === "memo" && tab.memoId)
      : [],
  );

describe("FakeHub", () => {
  it("a layout written before the other saved windows start keeps theirs", () => {
    const data = defaultFakeData();
    data.session = JSON.stringify({ version: 2, windows: [layout("a"), layout("b")] });
    const first = new FakeHub("ws-1");
    first.register(data);
    // The second window's page has not started yet: the native side made it at launch all the same.
    first.writeLayout(data, layout("c"));
    expect(memoIds(data.session)).toEqual([["c"], ["b"]]);
    const second = new FakeHub("ws-2");
    second.register(data);
    expect(second.layout(data)).toMatchObject({ layout: { tabs: [{ memoId: "b" }] } });
    second.writeLayout(data, layout("d"));
    expect(memoIds(data.session)).toEqual([["c"], ["d"]]);
  });

  it("a quit keeps the layouts of saved windows whose pages never started", () => {
    const data = defaultFakeData();
    data.session = JSON.stringify({ version: 2, windows: [layout("a"), layout("b")] });
    const first = new FakeHub("ws-1");
    first.register(data);
    first.quit(data);
    expect(memoIds(data.session)).toEqual([["a"], ["b"]]);
  });

  it("a window opened before the saved ones start does not take a saved one's label", () => {
    const data = defaultFakeData();
    data.session = JSON.stringify({ version: 2, windows: [layout("a"), layout("b")] });
    const first = new FakeHub("ws-1");
    first.register(data);
    // ⌥⌘N while ws-2 has not started: ws-2 is the second saved window's.
    expect(first.openFresh(data)).toBe("ws-3");
    const second = new FakeHub("ws-2");
    second.register(data);
    expect(second.layout(data)).toMatchObject({ layout: { tabs: [{ memoId: "b" }] } });
  });

  it("the last started window closing while saved ones wait drops its layout", () => {
    const data = defaultFakeData();
    data.session = JSON.stringify({ version: 2, windows: [layout("a"), layout("b")] });
    const first = new FakeHub("ws-1");
    first.register(data);
    first.closed(data);
    // ws-2 is still open, as the native side made it: ws-1's layout leaves the file.
    expect(memoIds(data.session)).toEqual([["b"]]);
    const second = new FakeHub("ws-2");
    second.register(data);
    expect(second.layout(data)).toMatchObject({ layout: { tabs: [{ memoId: "b" }] } });
  });

  it("a saved window gets its own layout whichever page starts first", () => {
    const data = defaultFakeData();
    data.session = JSON.stringify({ version: 2, windows: [layout("a"), layout("b")] });
    const second = new FakeHub("ws-2");
    second.register(data);
    expect(second.layout(data)).toMatchObject({ layout: { tabs: [{ memoId: "b" }] } });
    second.writeLayout(data, layout("d"));
    // The file keeps the windows' order, not the order their pages started in.
    expect(memoIds(data.session)).toEqual([["a"], ["d"]]);
    const first = new FakeHub("ws-1");
    first.register(data);
    expect(first.layout(data)).toMatchObject({ layout: { tabs: [{ memoId: "a" }] } });
  });
});

describe("a notice to another window", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Two windows, each with its own copy of the data as two pages have: what `first` saves is in
   * `second`'s copy only once `arrive` is called. */
  const twoWindows = () => {
    const [mine, theirs] = [defaultFakeData(), defaultFakeData()];
    const [first, second] = [new FakeHub("ws-1"), new FakeHub("ws-2")];
    const heard: string[] = [];
    let looks = 0;
    first.register(mine);
    second.listen(
      () => {
        looks++;
        return theirs;
      },
      (event: HubEvent) => heard.push(event.type),
    );
    const save = () => first.saving(mine);
    const arrive = () => (theirs.saves = { ...mine.saves });
    return { first, heard, save, arrive, looks: () => looks };
  };

  it("is heard once what its sender saved is there, and in order", async () => {
    const { first, heard, save, arrive, looks } = twoWindows();
    save();
    first.send(["ws-2"], { type: "config" });
    first.send(["ws-2"], { type: "memos" });
    // Looked at again and again, and still not handed out.
    await vi.waitFor(() => expect(looks()).toBeGreaterThan(5));
    expect(heard).toEqual([]);
    arrive();
    await vi.waitFor(() => expect(heard).toEqual(["config", "memos"]));
  });

  it("is dropped with an error when the save never comes, and the next one is heard", async () => {
    let now = 0;
    vi.stubGlobal(
      "File",
      class {
        lastModified = (now += 500);
      },
    );
    const errors: unknown[] = [];
    vi.stubGlobal("queueMicrotask", (run: () => void) => {
      try {
        run();
      } catch (error) {
        errors.push(error);
      }
    });
    const { first, heard, save, arrive } = twoWindows();
    save();
    first.send(["ws-2"], { type: "config" });
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toContain(`${LOST_SAVE} ws-1's 1, told ws-2 "config"`);
    save();
    arrive();
    first.send(["ws-2"], { type: "memos" });
    await vi.waitFor(() => expect(heard).toEqual(["memos"]));
  });

  it("waits while the timers are held", async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      expect(await until(() => ++asked > 3, 1000)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a window loaded again goes on counting its saves", () => {
    const data = defaultFakeData();
    const before = new FakeHub("ws-1");
    before.register(data);
    before.saving(data);
    before.saving(data);
    const after = new FakeHub("ws-1");
    after.register(data);
    after.saving(data);
    expect(data.saves).toEqual({ "ws-1": 3 });
  });
});
