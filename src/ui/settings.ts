import type {
  Backend,
  EditorIndent,
  ExtensionRegistry,
  SettingsPatch,
  ThemeChoice,
  UpdateChannel,
} from "../backend/types";
import { describeError } from "../app/errors";
import {
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  errorCode,
  TRASH_DAYS_DEFAULT,
  TRASH_DAYS_MAX,
  TRASH_DAYS_MIN,
} from "../backend/types";
import { confirm, isSubmitEnter, modal } from "./dialogs";
import { h } from "./dom";
import { shortcutsSection } from "./shortcut-settings";
import { choiceOf, themeOptions, type ThemeOption } from "./theme-options";
import { workspacesSection } from "./workspace-settings";

/** The indent picker's choices (editor basics spec 「들여쓰기」). */
export const INDENT_OPTIONS: [EditorIndent, string][] = [
  ["spaces-2", "공백 2"],
  ["spaces-4", "공백 4"],
  ["tab", "탭"],
];

/** The update channels, and what picking one means: the version does not go back down. */
export const CHANNEL_OPTIONS: [UpdateChannel, string][] = [
  ["stable", "정식"],
  ["preview", "시험"],
];
export const CHANNEL_NOTE =
  "시험을 선택하면 출시 전 버전도 받습니다. 정식으로 바꾸면 더 높은 정식 버전이 나올 때까지 지금 버전을 사용합니다.";

export type SettingsSection = "general" | "workspaces" | "appearance" | "shortcuts" | "extensions";

export const SECTIONS: [SettingsSection, string][] = [
  ["general", "일반"],
  ["workspaces", "워크스페이스"],
  ["appearance", "모양"],
  ["shortcuts", "단축키"],
  ["extensions", "확장"],
];

export interface SettingsOptions {
  backend: Backend;
  /** Subscribes to config changes; returns the unsubscribe. */
  onConfigChanged: (handler: () => void) => () => void;
  /** Subscribes to the workspace list changing (`Backend.onWorkspacesChanged`); returns the
   * unsubscribe. */
  onWorkspacesChanged: (handler: () => void) => () => void;
  /** The section shown first; 「일반」 without one. */
  section?: SettingsSection;
  /** Hears each section picked, for the next opening to start there. */
  onSection?: (section: SettingsSection) => void;
}

/** The settings screen: a list of sections on the left, the picked one's settings on the right.
 * Every change is saved as it is made; the workspace root, a path, waits for 「적용」 or Enter. */
export function openSettings(options: SettingsOptions): Promise<void> {
  let disposeShortcuts = () => {};
  let disposeWorkspaces = () => {};
  /** The screen's config subscriptions: they end with it, whichever way it closes. */
  const subscriptions: (() => void)[] = [];
  const onConfigChanged = (handler: () => void) => {
    const unsubscribe = options.onConfigChanged(handler);
    subscriptions.push(unsubscribe);
    return unsubscribe;
  };
  return modal<true>((close) => {
    const { backend } = options;
    const panel = h("div", { class: "modal settings", role: "dialog" });
    const status = h("p", { class: "modal-error" });
    status.setAttribute("aria-live", "polite");
    /** What each typed field last got from the saved settings: input differing from it is an
     * edit not saved yet, which another setting's change must not wipe. */
    const synced = new Map<HTMLInputElement, string>();
    const sync = (input: HTMLInputElement, saved: string) => {
      if (input.value === (synced.get(input) ?? "") || input.value.trim() === saved)
        input.value = saved;
      synced.set(input, saved);
    };
    /** Saves a typed field on Enter as on leaving it. */
    const onEnter = (input: HTMLInputElement, commit: () => void) => {
      input.addEventListener("keydown", (event) => {
        if (!isSubmitEnter(event)) return;
        event.preventDefault();
        commit();
      });
    };
    const field = (label: string, control: HTMLInputElement | HTMLSelectElement) => {
      control.id = `settings-${control.name}`;
      return [h("label", { htmlFor: control.id, textContent: label }), control];
    };

    const fail = (error: unknown) => {
      status.textContent = describeError(error);
    };
    let reads = 0;
    let changing = 0;
    /** Makes a change of what `refresh` reads, as `SettingsStore.change` does: a read from before it
     * is dropped, and they are read again once the last change is answered. */
    const change = async (send: () => Promise<void>): Promise<void> => {
      changing++;
      reads++;
      try {
        await send();
      } finally {
        // A task later, so a field whose save failed has its saved value back first.
        if (--changing === 0) setTimeout(() => void refresh());
      }
    };
    // Only the field changed here is sent: a switch flipped a moment ago, or another window's
    // settings screen saving its own field, stays as the backend has it.
    const save = async (patch: SettingsPatch): Promise<boolean> => {
      try {
        await change(() => backend.patchSettings(patch));
        status.textContent = "";
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    };
    /** Saves a typed field's value, taken as saved at once: Enter and the `change` that may follow
     * it send it once. A save that fails gives the field its saved value back, so the same value
     * goes out again on the next Enter. */
    const saveTyped = async (input: HTMLInputElement, sent: string, patch: SettingsPatch) => {
      const before = synced.get(input) ?? "";
      synced.set(input, sent);
      if (!(await save(patch)) && synced.get(input) === sent) synced.set(input, before);
    };

    /** A number field saved as `patchOf` says once it is a number: rounded and brought into
     * `min`–`max` — the backend clamps as well; clamping here first is what lets the field show
     * the value saved. Empty or not a number, it goes back to the saved value and nothing is sent;
     * below `min` it is brought up to it, or goes back too (`below: "revert"`) where a small number
     * would not be what was meant. */
    const numberField = (
      input: HTMLInputElement,
      range: { min: number; max: number; below: "clamp" | "revert" },
      patchOf: (value: number) => SettingsPatch,
    ) => {
      input.min = String(range.min);
      input.max = String(range.max);
      input.step = "1";
      const commit = () => {
        const typed = input.value.trim() === "" ? NaN : Math.round(Number(input.value));
        const saved = synced.get(input) ?? "";
        if (!Number.isFinite(typed) || (range.below === "revert" && typed < range.min)) {
          input.value = saved;
          return;
        }
        const value = Math.min(range.max, Math.max(range.min, typed));
        input.value = String(value);
        if (input.value === saved) return;
        void saveTyped(input, input.value, patchOf(value));
      };
      input.addEventListener("change", commit);
      onEnter(input, commit);
    };

    // The placeholder is the default root, as the backend names it once the screen has asked.
    const rootInput = h("input", { name: "workspaceRoot" });
    rootInput.spellcheck = false;
    const autoCheck = h("input", { type: "checkbox", name: "updatesAutoCheck" });
    autoCheck.addEventListener("change", () => void save({ updatesAutoCheck: autoCheck.checked }));
    const channel = h(
      "select",
      { name: "updatesChannel" },
      ...CHANNEL_OPTIONS.map(([value, label]) => h("option", { value, textContent: label })),
    );
    channel.addEventListener(
      "change",
      () => void save({ updatesChannel: channel.value as UpdateChannel }),
    );
    const channelNote = h("p", {
      id: "settings-updatesChannelNote",
      class: "settings-note channel-note",
      textContent: CHANNEL_NOTE,
    });
    channel.setAttribute("aria-describedby", channelNote.id);
    // Global quick note spec 「메뉴 막대 아이콘」: off by default.
    const trayVisible = h("input", { type: "checkbox", name: "trayVisible" });
    trayVisible.addEventListener("change", () => void save({ trayVisible: trayVisible.checked }));
    // Memo trash spec 「자동 비우기」. Under 1 goes back rather than up to 1 day: a 0 typed to mean
    // 「never」 would otherwise empty the trash of everything a day old.
    const trashDays = h("input", { type: "number", name: "trashRetentionDays" });
    numberField(
      trashDays,
      { min: TRASH_DAYS_MIN, max: TRASH_DAYS_MAX, below: "revert" },
      (days) => ({ trashRetentionDays: days }),
    );
    // On empties the trash after the days below; off is 「안 비움」 (`trashRetentionDays: null`).
    const trashAuto = h("input", { type: "checkbox", name: "trashAuto" });
    const trashDaysText = h("span", {
      id: "settings-trashDaysText",
      class: "trash-days-unit",
      textContent: "일이 지난 메모를 영구 삭제",
    });
    trashDays.setAttribute("aria-labelledby", trashDaysText.id);
    const trashDaysRow = h("div", { class: "settings-row trash-days" }, trashDays, trashDaysText);
    const showTrashAuto = (on: boolean) => {
      trashAuto.checked = on;
      trashDays.disabled = !on;
      trashDaysRow.classList.toggle("off", !on);
    };
    trashAuto.addEventListener("change", () => {
      showTrashAuto(trashAuto.checked);
      // Back on, the days the field shows count again.
      const days = trashAuto.checked ? Number(synced.get(trashDays) ?? TRASH_DAYS_DEFAULT) : null;
      void save({ trashRetentionDays: days });
    });
    const generalSection = () => {
      const pick = h("button", { textContent: "폴더 선택…" });
      pick.addEventListener("click", async () => {
        try {
          // At the root in use: the default one, `~/.tote`, is hidden from a dialog left where it was.
          const folder = await backend.pickFolder((await backend.workspaceRoots()).current);
          if (folder) rootInput.value = folder;
        } catch (error) {
          fail(error);
        }
      });
      // A path is saved once it is whole, not as it is typed.
      const saveRoot = () => void save({ workspaceRoot: rootInput.value.trim() || null });
      const apply = h("button", { textContent: "적용" });
      apply.addEventListener("click", saveRoot);
      onEnter(rootInput, saveRoot);
      const [label] = field("워크스페이스 루트", rootInput);
      return h(
        "div",
        { class: "settings-form" },
        label,
        h("div", { class: "settings-row" }, rootInput, pick, apply),
        ...field("실행할 때 업데이트 확인", autoCheck),
        ...field("업데이트 채널", channel),
        channelNote,
        ...field("메뉴 막대에 아이콘 표시", trayVisible),
        ...field("휴지통 자동 비우기", trashAuto),
        trashDaysRow,
      );
    };

    const preview = h("input", { type: "checkbox", name: "sidebarPreview" });
    preview.addEventListener("change", () => void save({ sidebarPreview: preview.checked }));

    const lineNumbers = h("input", { type: "checkbox", name: "editorLineNumbers" });
    lineNumbers.addEventListener(
      "change",
      () => void save({ editorLineNumbers: lineNumbers.checked }),
    );
    const check = (name: string, patch: (on: boolean) => SettingsPatch) => {
      const box = h("input", { type: "checkbox", name });
      box.addEventListener("change", () => void save(patch(box.checked)));
      return box;
    };
    const foldGutter = check("editorFoldGutter", (on) => ({ editorFoldGutter: on }));
    const wrap = check("editorWrap", (on) => ({ editorWrap: on }));
    const charCount = check("editorCharCount", (on) => ({ editorCharCount: on }));
    const indent = h(
      "select",
      { name: "editorIndent" },
      ...INDENT_OPTIONS.map(([value, label]) => h("option", { value, textContent: label })),
    );
    indent.addEventListener(
      "change",
      () => void save({ editorIndent: indent.value as EditorIndent }),
    );
    const fontSize = h("input", { type: "number", name: "editorFontSize" });
    numberField(
      fontSize,
      { min: EDITOR_FONT_SIZE_MIN, max: EDITOR_FONT_SIZE_MAX, below: "clamp" },
      (size) => ({ editorFontSize: size }),
    );
    const fontFamily = h("input", { name: "editorFontFamily", placeholder: "기본 글꼴" });
    fontFamily.spellcheck = false;
    const commitFontFamily = () => {
      const font = fontFamily.value.trim();
      if (font === (synced.get(fontFamily) ?? "")) return;
      void saveTyped(fontFamily, font, { editorFontFamily: font });
    };
    fontFamily.addEventListener("change", commitFontFamily);
    onEnter(fontFamily, commitFontFamily);

    // Auto follows the OS; light and dark keep the app's appearance whatever the OS's; a theme is
    // drawn whatever the OS's (theme picker spec 「고르개」). Its options come with the registry.
    const themePicker = h("select", { name: "themeMode" });
    themePicker.addEventListener(
      "change",
      () => void save({ themeMode: choiceOf(themePicker.value) }),
    );
    const showThemes = (choice: ThemeChoice | undefined, registry: ExtensionRegistry) => {
      const options = themeOptions(choice, registry);
      const option = ({ value, label, disabled }: ThemeOption) =>
        h("option", { value, textContent: label, disabled: !!disabled });
      themePicker.replaceChildren(
        ...options.modes.map(option),
        h("optgroup", { label: "테마" }, ...options.themes.map(option)),
      );
      themePicker.value = options.selected;
    };
    const heading = (text: string) => h("h2", { class: "settings-heading", textContent: text });
    // One grid for the three groups: their controls line up under one another.
    const appearanceSection = h(
      "div",
      { class: "settings-form" },
      heading("테마"),
      ...field("테마", themePicker),
      heading("편집기"),
      ...field("줄 번호 표시", lineNumbers),
      ...field("접기 버튼 표시", foldGutter),
      ...field("줄 바꿈", wrap),
      ...field("들여쓰기", indent),
      ...field("글꼴 크기", fontSize),
      ...field("글꼴", fontFamily),
      ...field("글자 수 표시", charCount),
      heading("사이드바"),
      ...field("메모 목록에 내용 표시", preview),
    );

    const list = h("div", { class: "extension-list" });
    const problems = h("ul", { class: "extension-problems" });
    const precedence = (value: "user" | "bundled", label: string) => {
      const radio = h("input", { type: "radio", name: "precedence", value });
      radio.addEventListener("change", () => void save({ precedence: value }));
      return h("label", {}, radio, label);
    };
    const installFile = h("button", { textContent: "파일에서 설치…" });
    const installFolder = h("button", { textContent: "폴더에서 설치…" });
    const install = async (path: string | null) => {
      if (!path) return;
      try {
        await backend.installExtension(path, false);
      } catch (error) {
        if (errorCode(error) !== "already-installed") return fail(error);
        const message = error instanceof Error ? error.message : String(error);
        const [id, version] = message.split(" ");
        if (!(await confirm(`설치된 ${id} ${version} 확장을 교체할까요?`, "교체"))) return;
        try {
          await backend.installExtension(path, true);
        } catch (again) {
          fail(again);
        }
      }
    };
    const pickAndInstall = async (pick: () => Promise<string | null>) => {
      try {
        await install(await pick());
      } catch (error) {
        fail(error);
      }
    };
    installFile.addEventListener(
      "click",
      () => void pickAndInstall(() => backend.pickExtensionPackage()),
    );
    installFolder.addEventListener("click", () => void pickAndInstall(() => backend.pickFolder()));
    const extensionSection = h(
      "div",
      {},
      h(
        "div",
        { class: "settings-row" },
        installFile,
        installFolder,
        h("span", {
          class: "settings-note viewer-note",
          textContent: "설치한 확장에서는 테마와 언어만 사용할 수 있습니다.",
        }),
      ),
      list,
      problems,
      h(
        "div",
        { class: "settings-row" },
        "같은 파일 형식을 여러 확장이 지원하면: ",
        precedence("user", "직접 설치한 확장 우선"),
        precedence("bundled", "기본 확장 우선"),
      ),
    );

    const renderExtensions = (registry: ExtensionRegistry) => {
      list.replaceChildren(
        ...registry.extensions.map((ext) => {
          const row = h("div", { class: `extension-row ${ext.source}` });
          row.append(
            h("span", { class: "extension-name", textContent: ext.displayName }),
            h("span", { class: "extension-id", textContent: `${ext.id}@${ext.version}` }),
            h("span", {
              class: "extension-source",
              textContent: ext.source === "bundled" ? "기본" : "직접 설치",
            }),
          );
          if (ext.source === "user") {
            const enabled = h("input", { type: "checkbox", checked: ext.enabled, title: "활성" });
            enabled.addEventListener(
              "change",
              () =>
                void change(() => backend.setExtensionEnabled(ext.id, enabled.checked)).catch(fail),
            );
            const remove = h("button", { textContent: "제거" });
            remove.addEventListener("click", async () => {
              if (await confirm(`‘${ext.displayName}’ 확장을 제거할까요?`, "제거"))
                await backend.removeExtension(ext.id).catch(fail);
            });
            row.append(enabled, remove);
          }
          return row;
        }),
      );
      problems.replaceChildren(
        ...registry.problems.map((p) => h("li", { textContent: `${p.path}: ${p.message}` })),
      );
      problems.hidden = registry.problems.length === 0;
    };

    const refresh = async () => {
      if (changing > 0) return;
      const mine = ++reads;
      try {
        const [current, registry, roots] = await Promise.all([
          backend.settings(),
          backend.extensionRegistry(),
          backend.workspaceRoots(),
        ]);
        if (mine !== reads) return;
        sync(rootInput, current.workspaceRoot ?? "");
        rootInput.placeholder = roots.defaultShown;
        lineNumbers.checked = current.editor.lineNumbers;
        foldGutter.checked = current.editor.foldGutter;
        wrap.checked = current.editor.wrap;
        indent.value = current.editor.indent;
        charCount.checked = current.editor.charCount;
        preview.checked = current.sidebar.preview;
        autoCheck.checked = current.updates.autoCheck;
        channel.value = current.updates.channel ?? "stable";
        trayVisible.checked = current.tray?.visible ?? false;
        sync(fontSize, String(current.editor.fontSize));
        // Off, the field keeps the days it shows, for when it is on again.
        const days = current.trash.retentionDays;
        if (days !== null) sync(trashDays, String(days));
        else if (!synced.has(trashDays)) sync(trashDays, String(TRASH_DAYS_DEFAULT));
        showTrashAuto(days !== null);
        sync(fontFamily, current.editor.fontFamily);
        // Rust always sends one; an old fake backend seed has none, which is auto.
        showThemes(current.theme.mode, registry);
        panel.querySelector<HTMLInputElement>(
          `input[name=precedence][value=${current.extensions.precedence}]`,
        )!.checked = true;
        renderExtensions(registry);
      } catch (error) {
        if (mine === reads) fail(error);
      }
    };
    onConfigChanged(() => void refresh());
    const done = h("button", { textContent: "닫기", class: "primary" });
    done.addEventListener("click", () => close(true));

    const shortcuts = shortcutsSection({ backend, onConfigChanged });
    disposeShortcuts = shortcuts.dispose;
    const workspaces = workspacesSection({
      backend,
      onWorkspacesChanged: options.onWorkspacesChanged,
      fail,
      saved: () => (status.textContent = ""),
    });
    disposeWorkspaces = workspaces.dispose;
    const contents: Record<SettingsSection, HTMLElement> = {
      general: generalSection(),
      workspaces: workspaces.el,
      appearance: appearanceSection,
      shortcuts: shortcuts.el,
      extensions: extensionSection,
    };
    const tabs = SECTIONS.map(([section, label]) => {
      const tab = h("button", {
        class: "settings-tab",
        id: `settings-tab-${section}`,
        role: "tab",
        textContent: label,
      });
      tab.setAttribute("aria-controls", `settings-panel-${section}`);
      tab.addEventListener("click", () => show(section));
      const body = h(
        "div",
        { class: "settings-panel", id: `settings-panel-${section}`, role: "tabpanel" },
        contents[section],
      );
      body.setAttribute("aria-labelledby", tab.id);
      return { section, tab, body };
    });
    const show = (section: SettingsSection, focus = false) => {
      for (const each of tabs) {
        const shown = each.section === section;
        each.tab.setAttribute("aria-selected", String(shown));
        // One stop for Tab in the list; the arrows move within it.
        each.tab.tabIndex = shown ? 0 : -1;
        each.body.hidden = !shown;
        if (shown && focus) each.tab.focus();
      }
      options.onSection?.(section);
    };
    const tabList = h(
      "div",
      { class: "settings-tabs", role: "tablist" },
      ...tabs.map((each) => each.tab),
    );
    tabList.setAttribute("aria-orientation", "vertical");
    tabList.addEventListener("keydown", (event) => {
      const at = tabs.findIndex((each) => each.tab.getAttribute("aria-selected") === "true");
      const to =
        event.key === "ArrowDown"
          ? (at + 1) % tabs.length
          : event.key === "ArrowUp"
            ? (at - 1 + tabs.length) % tabs.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? tabs.length - 1
                : -1;
      if (to < 0) return;
      event.preventDefault();
      show(tabs[to].section, true);
    });
    const initial = options.section ?? "general";
    show(initial);
    tabs.find((each) => each.section === initial)!.tab.dataset.autofocus = "";

    const title = h("h1", { id: "settings-title", textContent: "설정" });
    panel.setAttribute("aria-labelledby", title.id);
    panel.append(
      title,
      h("div", { class: "settings-body" }, tabList, ...tabs.map((each) => each.body)),
      status,
      h("div", { class: "modal-buttons" }, done),
    );
    void refresh();
    return panel;
  }).then(() => {
    disposeShortcuts();
    disposeWorkspaces();
    for (const unsubscribe of subscriptions) unsubscribe();
  });
}
