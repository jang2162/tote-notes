import { expect, test, type Locator, type Page } from "@playwright/test";

import { fakeMemo } from "../../src/backend/fake";
import { menu, plainSettingsOnly, settingsScreen, start } from "./helpers";

/** The controls under `root` whose focus ring a scrolling or clipping box cuts: each is focused as
 * Tab would focus it — scrolled into view — and its ring (the outline outside the border) must lie
 * inside the visible box of every ancestor that clips. */
async function clippedRings(root: Locator): Promise<string[]> {
  return root.evaluate(async (root) => {
    const controls = root.querySelectorAll<HTMLElement>(
      "button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
    );
    const cut: string[] = [];
    for (const control of controls) {
      if (control.getClientRects().length === 0 || control.matches(":disabled")) continue;
      // As Tab brings a control into view: to the nearest edge, where a ring is most often cut.
      // With its ring drawn as Tab draws it: WebKit draws none on a button a script focuses.
      // React's parts draw it a frame later, and only when the last thing pressed was a key.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      control.focus({ preventScroll: true, focusVisible: true });
      control.scrollIntoView({ block: "nearest", inline: "nearest" });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // React's switch, box and radio hide their input: the ring is on what is drawn beside it.
      const beside = [...(control.closest("label")?.querySelectorAll("*") ?? [])].find(
        (each) => each !== control && getComputedStyle(each).outlineStyle !== "none",
      );
      const drawn = control.matches("input[type=checkbox], input[type=radio]")
        ? (beside ?? control)
        : control;
      const style = getComputedStyle(drawn);
      const ring =
        style.outlineStyle === "none"
          ? 0
          : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const own = drawn.getBoundingClientRect();
      for (let box = drawn.parentElement; box; box = box.parentElement) {
        const clip = getComputedStyle(box);
        if (clip.overflowX === "visible" && clip.overflowY === "visible") continue;
        const edge = box.getBoundingClientRect();
        const left = edge.left + parseFloat(clip.borderLeftWidth);
        const top = edge.top + parseFloat(clip.borderTopWidth);
        const sides = {
          left: own.left - ring - left,
          top: own.top - ring - top,
          right: left + box.clientWidth - (own.right + ring),
          bottom: top + box.clientHeight - (own.bottom + ring),
        };
        const short = Object.entries(sides).filter(([, room]) => room < -0.5);
        if (short.length > 0) {
          const name =
            control.getAttribute("name") ??
            control.getAttribute("aria-label") ??
            (control.textContent?.trim() || control.className);
          cut.push(
            `${control.tagName.toLowerCase()} 「${name}」 in .${box.className}: ${short
              .map(([side, room]) => `${side} ${room.toFixed(1)}`)
              .join(", ")}`,
          );
        }
      }
    }
    return cut;
  });
}

async function eachSection(page: Page): Promise<Locator> {
  await menu(page, "settings");
  return settingsScreen(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`no focus ring is cut in any section of the settings screen (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await start(page);
    const panel = await eachSection(page);
    const tabs = panel.getByRole("tab");
    const names = await tabs.allTextContents();
    expect(names.length).toBeGreaterThan(3);
    for (const name of names) {
      await panel.getByRole("tab", { name, exact: true }).click();
      expect.soft(await clippedRings(panel), name).toEqual([]);
    }
  });
}

// Measured clean when the settings panel was fixed (2026-10-26); kept so a new clipping box shows.
test("no focus ring is cut in the dialogs, the find bar or the window around them", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("회의.md", "v3 회의") },
    backups: { a: [{ snapshot: "20261012-100000", file: "회의.md", text: "v1" }] },
  });
  await page.locator(".memo-row", { hasText: "회의" }).click();
  await expect(page.locator(".cm-content")).toHaveText("v3 회의");
  const report: Record<string, string[]> = {};
  for (const [command, selector] of [
    ["rename", ".modal"],
    ["new-workspace", ".modal"],
    ["versions", ".modal"],
  ] as const) {
    await menu(page, command);
    await expect(page.locator(selector)).toBeVisible();
    report[command] = await clippedRings(page.locator(selector));
    await page.keyboard.press("Escape");
    await expect(page.locator(".modal")).toHaveCount(0);
  }
  await page.locator(".cm-content").click();
  await page.keyboard.press("Meta+f");
  await expect(page.locator(".find-bar")).toBeVisible();
  report.find = await clippedRings(page.locator(".find-bar"));
  await menu(page, "search-workspace");
  report.search = await clippedRings(page.locator("body"));
  await page.evaluate(() =>
    window.__tote.backend.offerUpdate({ version: "0.2.0", current: "0.1.0", notes: "x" }),
  );
  await expect(page.locator(".modal.update")).toBeVisible();
  report.update = await clippedRings(page.locator(".modal.update"));
  await page.keyboard.press("Escape");
  await expect(page.locator(".modal")).toHaveCount(0);
  // The offer put up the update button beside the settings button at the foot of the sidebar,
  // against the window's edge.
  await expect(page.locator(".update-button")).toBeVisible();
  report.sidebar = await clippedRings(page.locator(".sidebar"));
  expect(report).toEqual({
    rename: [],
    "new-workspace": [],
    versions: [],
    find: [],
    search: [],
    update: [],
    sidebar: [],
  });
});

// The lead's expand button shows only while the sidebar is collapsed, against the window's left
// edge; on macOS the traffic lights' room comes before it.
for (const [layout, seed] of [
  ["not on macOS", {}],
  ["macOS", { macTitlebar: true }],
] as const) {
  test(`no focus ring is cut in the lead of the collapsed sidebar (${layout})`, async ({
    page,
  }) => {
    await start(page, seed);
    await page.getByRole("button", { name: "사이드바 접기", exact: true }).click();
    await expect
      .poll(() => page.locator(".sidebar").evaluate((el) => el.getBoundingClientRect().width))
      .toBe(0);
    await expect(page.locator(".tab-lead button")).toBeVisible();
    expect(await clippedRings(page.locator(".tab-lead"))).toEqual([]);
  });
}

// Left to the system, the ring and the checkboxes take its accent colour, blue by default. The ring
// has to be solid: WebKit reports the colour given to an `auto` one, and draws it blue all the same.
for (const scheme of ["light", "dark"] as const) {
  test(`the focus ring and the checkboxes are in the accent colour (${scheme})`, async ({
    page,
  }) => {
    plainSettingsOnly();
    await page.emulateMedia({ colorScheme: scheme });
    await start(page);
    const panel = await eachSection(page);
    const drawn = await panel
      .locator("input[type=checkbox]")
      .first()
      .evaluate((box) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "var(--accent)";
        const accent = getComputedStyle(probe).color;
        probe.remove();
        (box as HTMLElement).focus({ focusVisible: true } as FocusOptions);
        const style = getComputedStyle(box);
        return {
          accent,
          ring: `${style.outlineStyle} ${style.outlineColor}`,
          box: style.accentColor,
        };
      });
    expect(drawn).toEqual({
      accent: drawn.accent,
      ring: `solid ${drawn.accent}`,
      box: drawn.accent,
    });
  });
}
