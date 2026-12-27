import { expect, test, type Page } from "@playwright/test";

import { fakeMemo } from "../../src/backend/fake";
import {
  UPDATE,
  drawnWithReact,
  menu,
  plainOnly,
  quietErrors,
  settingsScreen,
  start,
} from "./helpers";

// That the button goes up in every window, later ones too, and that only the menu's check asks
// — in one window — is Rust's (`a_found_update_puts_its_button_up_in_every_window`,
// `the_menus_check_puts_the_button_up_and_asks_in_one_window` in src-tauri/src/app/mod.rs); so is
// the restart writing every window (`a_restart_waits_on_the_windows_a_quit_would`). These check
// the page's side. `offer` is the menu's check; `announce` the one at launch.

const OFFER = { version: "0.2.0", current: "0.1.0", notes: "검색이 빨라졌습니다." };

const offer = (page: Page) => page.evaluate((o) => window.__tote.backend.offerUpdate(o), OFFER);
const announce = (page: Page) =>
  page.evaluate((o) => window.__tote.backend.announceUpdate(o), OFFER);
const updateLog = (page: Page) => page.evaluate(() => window.__tote.backend.data.update);
const dialog = (page: Page) => page.locator(UPDATE);
const updateButton = (page: Page) => page.locator(".update-button");
const pendingTaken = (page: Page) =>
  expect.poll(() => page.evaluate(() => window.__tote.backend.data.pending.length)).toBe(0);

test("an update found at launch puts up a button at the bottom left and asks nothing", async ({
  page,
}) => {
  await start(page);
  await expect(updateButton(page)).toBeHidden();
  await announce(page);
  await expect(updateButton(page)).toHaveText("업데이트 0.2.0");
  await expect(updateButton(page)).toHaveAttribute("title", "업데이트 0.2.0");
  await pendingTaken(page);
  await expect(dialog(page)).toHaveCount(0);
  // The foot of the sidebar, the window's bottom left: beside the settings button, in its row
  // (sidebar-footer.spec.ts has the row).
  const box = (await updateButton(page).boundingBox())!;
  const settings = (await page.locator(".settings-button").boundingBox())!;
  const sidebar = (await page.locator(".sidebar").boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(settings.x + settings.width);
  expect(box.x + box.width).toBeLessThanOrEqual(sidebar.x + sidebar.width);
  expect(viewport.height - (box.y + box.height)).toBeLessThan(20);

  await updateButton(page).click();
  await expect(dialog(page)).toContainText(
    "Tote Notes 0.2.0 버전이 있습니다. 현재 버전은 0.1.0입니다.",
  );
  await expect(page.getByRole("button", { name: "업데이트하고 다시 시작" })).toBeFocused();
  await page.getByRole("button", { name: "나중에", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  // 「나중에」 keeps the button: the way back to the dialog.
  await expect(updateButton(page)).toBeVisible();
  await updateButton(page).click();
  await expect(dialog(page)).toBeVisible();
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("the menu's check asks at once and puts up the button too", async ({ page }) => {
  await start(page);
  await offer(page);
  await expect(dialog(page)).toBeVisible();
  await expect(updateButton(page)).toHaveText("업데이트 0.2.0");
});

test("a change of channel takes the button of the update found on the old one down", async ({
  page,
}) => {
  const channel = (to: "stable" | "preview") =>
    page.evaluate((updatesChannel) => window.__tote.backend.patchSettings({ updatesChannel }), to);
  await start(page);
  await announce(page);
  await expect(updateButton(page)).toBeVisible();
  // The same channel again is no change.
  await channel("stable");
  await pendingTaken(page);
  await expect(updateButton(page)).toBeVisible();
  await channel("preview");
  await expect(updateButton(page)).toBeHidden();
  expect(await page.evaluate(() => window.__tote.backend.currentUpdate())).toBeNull();
  // What the new channel has puts it up again.
  await announce(page);
  await expect(updateButton(page)).toHaveText("업데이트 0.2.0");
  // Being downloaded, it stays until the download ends (「an update downloaded as the channel is
  // changed …」 below).
  await page.evaluate(() => window.__tote.backend.installElsewhere());
  await channel("stable");
  await pendingTaken(page);
  await expect(updateButton(page)).toBeVisible();
});

const GONE =
  "업데이트 채널이 변경되어 Tote Notes 0.2.0 버전을 설치하지 않았습니다. 새 버전은 메뉴의 ‘업데이트 확인…’에서 확인하세요.";
const install = (page: Page) => page.getByRole("button", { name: "업데이트하고 다시 시작" });
const pickPreview = (page: Page) =>
  page.evaluate(() => window.__tote.backend.patchSettings({ updatesChannel: "preview" }));

for (const fails of [false, true])
  test(`an update downloaded as the channel is changed is not installed${fails ? ", nor offered again when the download fails" : ""}`, async ({
    page,
  }) => {
    await start(page);
    await offer(page);
    await page.evaluate(() => window.__tote.backend.holdInstall());
    if (fails)
      await page.evaluate(() => window.__tote.backend.failNextInstall("연결이 끊겼습니다."));
    await install(page).click();
    await expect(dialog(page)).toContainText("다운로드 중 50%");
    await pickPreview(page);
    await expect(updateButton(page)).toBeVisible();
    await page.evaluate(() => window.__tote.backend.releaseInstall());
    // Not a failure to try again, and no restart.
    await expect(dialog(page)).toHaveText(`${GONE}닫기`);
    await expect(updateButton(page)).toBeHidden();
    const close = page.getByRole("button", { name: "닫기", exact: true });
    await expect(close).toBeFocused();
    await close.click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await updateLog(page)).toMatchObject({ installCalls: 1, restartCalls: 0 });
  });

test("the question about an update whose channel was left installs nothing", async ({ page }) => {
  await start(page);
  await offer(page);
  await expect(dialog(page)).toBeVisible();
  await pickPreview(page);
  await install(page).click();
  await expect(dialog(page)).toHaveText(`${GONE}닫기`);
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("only the version the dialog names is installed: another found since is asked about", async ({
  page,
}) => {
  await start(page);
  await offer(page);
  await expect(dialog(page)).toContainText("Tote Notes 0.2.0 버전이 있습니다.");
  // The channel was changed in another window, and the new one has another version.
  await pickPreview(page);
  await page.evaluate(() =>
    window.__tote.backend.announceUpdate({
      version: "0.3.0-preview.1",
      current: "0.1.0",
      notes: null,
    }),
  );
  await install(page).click();
  await expect(dialog(page)).toContainText(
    "Tote Notes 0.3.0-preview.1 버전이 있습니다. 현재 버전은 0.1.0입니다.",
  );
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
  await expect(install(page)).toBeFocused();
  await install(page).click();
  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  expect(await updateLog(page)).toMatchObject({ installCalls: 1, restartCalls: 1 });
});

test("the button asks as the update stands when pressed", async ({ page }) => {
  await start(page);
  await announce(page);
  await expect(updateButton(page)).toBeVisible();
  // Another window began downloading it after the button went up.
  await page.evaluate(() => window.__tote.backend.installElsewhere());
  await updateButton(page).click();
  await expect(dialog(page)).toHaveText(
    "다른 창에서 Tote Notes 0.2.0 버전을 다운로드하는 중입니다.닫기",
  );
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("the button after an install in this run asks only for the restart", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.refuseNextRestart());
  await announce(page);
  await updateButton(page).click();
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toContainText("업데이트를 설치했습니다.");
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  await updateButton(page).click();
  await expect(dialog(page)).toContainText(
    "업데이트를 설치했습니다. 다시 시작하면 새 버전이 열립니다.",
  );
  await expect(page.getByRole("button", { name: "업데이트하고 다시 시작" })).toHaveCount(0);
  expect((await updateLog(page))?.installCalls).toBe(1);
});

test("an update offer asks once and installs nothing until accepted", async ({ page }) => {
  await start(page);
  await offer(page);
  await expect(dialog(page)).toContainText(
    "Tote Notes 0.2.0 버전이 있습니다. 현재 버전은 0.1.0입니다.",
  );
  await expect(dialog(page).locator("details summary")).toHaveText("변경 사항");
  await expect(dialog(page).locator("details pre")).toHaveText("검색이 빨라졌습니다.");
  await expect(page.getByRole("button", { name: "업데이트하고 다시 시작" })).toBeFocused();
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);

  await page.getByRole("button", { name: "나중에", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  // Nothing comes back by itself: the offer was taken with the pending opens.
  await page.evaluate(() => window.__tote.backend.poke());
  await expect(dialog(page)).toHaveCount(0);
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("accepting writes every open memo before the restart", async ({ page }) => {
  await page.clock.install();
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toContainText("우유");
  // The save timer does not run: only the restart's round writes what is typed now.
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 2 } }));
  await page.keyboard.insertText(" 계란");
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("우유");

  await page.evaluate(() => window.__tote.backend.holdInstall());
  await offer(page);
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("다운로드 중 50%");
  // Nothing in the dialog takes a press or Escape while it downloads.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible();
  for (const button of await dialog(page).getByRole("button").all()) {
    await expect(button).toBeDisabled();
  }
  await page.evaluate(() => window.__tote.backend.releaseInstall());

  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  await expect(dialog(page).getByRole("status")).toHaveText("저장하고 다시 시작하는 중");
  const log = await updateLog(page);
  expect(log?.installCalls).toBe(1);
  // Written by the restart's round, before the restart: the memo held the typed text by then.
  expect(log?.memosAtRestart).toEqual({ a: "우유 계란" });
});

test("a cancelled restart leaves the update installed and says so", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.refuseNextRestart());
  await offer(page);
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toContainText(
    "업데이트를 설치했습니다. 다시 시작하면 새 버전이 열립니다.",
  );
  await expect(page.getByRole("button", { name: "닫기", exact: true })).toBeVisible();
  expect((await updateLog(page))?.restarted).toBe(false);

  await page.getByRole("button", { name: "다시 시작", exact: true }).click();
  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  const log = await updateLog(page);
  expect(log?.restartCalls).toBe(2);
  // Installed once: the second press only restarts.
  expect(log?.installCalls).toBe(1);
});

test("a restart refused while another window writes can be pressed again", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.busyNextRestart());
  await offer(page);
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toContainText(
    "다른 창에서 저장하는 중입니다. 잠시 후 다시 시도하세요.",
  );
  await page.getByRole("button", { name: "다시 시작", exact: true }).click();
  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  expect((await updateLog(page))?.installCalls).toBe(1);
});

test("an install that fails says why and can be retried", async ({ page }) => {
  // The words are Rust's (`install_failure_words`, src-tauri/src/app/update.rs).
  const why = "앱이 읽기 전용 자리에 있습니다. 지금 버전은 그대로 쓸 수 있습니다.";
  await quietErrors(page, why);
  await start(page);
  await page.evaluate((words) => window.__tote.backend.failNextInstall(words), why);
  await offer(page);
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toContainText(`업데이트하지 못했습니다. ${why}`);
  expect((await updateLog(page))?.restarted).toBe(false);
  await page.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  expect((await updateLog(page))?.installCalls).toBe(2);
});

test("an update offer opens over the settings screen and Escape closes only it", async ({
  page,
}) => {
  await start(page);
  await menu(page, "settings");
  const settings = settingsScreen(page);
  await expect(settings).toBeVisible();
  await offer(page);
  // React's screens are all of one role: the settings are one of them.
  const under = drawnWithReact("dialogs") ? 1 : 0;
  await expect(dialog(page)).toHaveCount(under + 1);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(under);
  await expect(settings).toBeVisible();
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("a second offer while the dialog is open does not stack another", async ({ page }) => {
  await start(page);
  await offer(page);
  await expect(dialog(page)).toBeVisible();
  // The menu's check finding the same release again, in the same window.
  await offer(page);
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.pending.length)).toBe(0);
  await expect(dialog(page)).toHaveCount(1);
});

test("an update installed in this run asks only for the restart", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.refuseNextRestart());
  await offer(page);
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toContainText("업데이트를 설치했습니다.");
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  // The menu's check finds it again: the running version is still the old one.
  await offer(page);
  await expect(dialog(page)).toContainText(
    "업데이트를 설치했습니다. 다시 시작하면 새 버전이 열립니다.",
  );
  await expect(page.getByRole("button", { name: "업데이트하고 다시 시작" })).toHaveCount(0);
  await page.getByRole("button", { name: "다시 시작", exact: true }).click();
  await expect.poll(async () => (await updateLog(page))?.restarted).toBe(true);
  expect((await updateLog(page))?.installCalls).toBe(1);
});

test("an offer while another window downloads the update says so", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.installElsewhere());
  await offer(page);
  await expect(dialog(page)).toHaveText(
    "다른 창에서 Tote Notes 0.2.0 버전을 다운로드하는 중입니다.닫기",
  );
  await expect(page.getByRole("button", { name: "닫기", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

test("accepting after another window began downloading says it is downloading there", async ({
  page,
}) => {
  await start(page);
  await offer(page);
  // Both windows were asked before either accepted; the other one was first.
  await page.evaluate(() => window.__tote.backend.installElsewhere());
  await page.getByRole("button", { name: "업데이트하고 다시 시작" }).click();
  await expect(dialog(page)).toHaveText(
    "다른 창에서 Tote Notes 0.2.0 버전을 다운로드하는 중입니다.닫기",
  );
  await expect(page.getByRole("button", { name: "다시 시도" })).toHaveCount(0);
  expect((await updateLog(page))?.installCalls ?? 0).toBe(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the buttons look off while it downloads (${scheme})`, async ({ page }) => {
    plainOnly("dialogs");
    await page.emulateMedia({ colorScheme: scheme });
    await start(page);
    await page.evaluate(() => window.__tote.backend.holdInstall());
    await offer(page);
    const accept = dialog(page).getByRole("button", { name: "업데이트하고 다시 시작" });
    const look = () =>
      accept.evaluate((el) => {
        const probe = document.body.appendChild(document.createElement("i"));
        const colour = (name: string) => {
          probe.style.color = `var(${name})`;
          return getComputedStyle(probe).color;
        };
        const { color, backgroundColor } = getComputedStyle(el);
        const names = { accent: colour("--accent"), bg: colour("--bg"), muted: colour("--muted") };
        probe.remove();
        return {
          filled: backgroundColor === names.accent,
          plain: backgroundColor === names.bg,
          muted: color === names.muted,
        };
      });
    expect(await look()).toEqual({ filled: true, plain: false, muted: false });
    await accept.click();
    await expect(accept).toBeDisabled();
    const off = { filled: false, plain: true, muted: true };
    await expect.poll(look).toEqual(off);
    // The pointer is still over it: no hover colour comes back.
    await accept.hover({ force: true });
    await expect.poll(look).toEqual(off);
  });
}
