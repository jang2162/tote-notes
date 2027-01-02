import { SettingsGroup, SettingsRow, TextInput } from "@develma/ui";

import {
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  type Backend,
  type EditorIndent,
} from "../../backend/types";
import { isSubmitEnter } from "../../ui/dialogs";
import { INDENT_OPTIONS } from "../../ui/settings";
import { choiceOf, themeOptions, type ThemeOption } from "../../ui/theme-options";
import { AddTheme } from "./AddTheme";
import { NumberField, SelectRow, SwitchRow, useSettings, useTyped } from "./fields";

const option = ({ value, label, disabled }: ThemeOption) => (
  <option key={value} value={value} disabled={disabled}>
    {label}
  </option>
);

function FontFamily({ saved }: { saved: string }) {
  const { store } = useSettings();
  const field = useTyped(saved);
  const commit = () => {
    const font = field.value.trim();
    if (font === field.synced()) return store.clear("editorFontFamily");
    field.send(font, () => store.save("editorFontFamily", { editorFontFamily: font }));
  };
  return (
    <TextInput
      name="editorFontFamily"
      className="tn-font"
      placeholder="기본 글꼴"
      spellCheck={false}
      value={field.value}
      onChange={(event) => field.type(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (!isSubmitEnter(event.nativeEvent)) return;
        event.preventDefault();
        commit();
      }}
    />
  );
}

export function Appearance({ backend }: { backend: Backend }) {
  const { errors, loaded } = useSettings().state;
  const { settings, registry } = loaded!;
  const { editor } = settings;
  // Rust always sends a mode; an old fake backend seed has none, which is auto.
  const themes = themeOptions(settings.theme.mode, registry);
  return (
    <>
      <SettingsGroup title={<h2 className="tn-heading">화면</h2>}>
        <SelectRow
          name="themeMode"
          label="테마"
          saved={themes.selected}
          patch={(value) => ({ themeMode: choiceOf(value) })}
        >
          {themes.modes.map(option)}
          <optgroup label="테마">{themes.themes.map(option)}</optgroup>
        </SelectRow>
        <AddTheme backend={backend} />
        <SwitchRow
          name="sidebarPreview"
          label="메모 목록에 내용 표시"
          saved={settings.sidebar.preview}
          patch={(on) => ({ sidebarPreview: on })}
        />
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">편집기</h2>}>
        <SwitchRow
          name="editorLineNumbers"
          label="줄 번호 표시"
          saved={editor.lineNumbers}
          patch={(on) => ({ editorLineNumbers: on })}
        />
        <SwitchRow
          name="editorFoldGutter"
          label="접기 버튼 표시"
          saved={editor.foldGutter}
          patch={(on) => ({ editorFoldGutter: on })}
        />
        <SwitchRow
          name="editorWrap"
          label="줄 바꿈"
          saved={editor.wrap}
          patch={(on) => ({ editorWrap: on })}
        />
        <SelectRow
          name="editorIndent"
          label="들여쓰기"
          saved={editor.indent}
          patch={(value) => ({ editorIndent: value as EditorIndent })}
        >
          {INDENT_OPTIONS.map(([value, label]) => option({ value, label }))}
        </SelectRow>
        <SettingsRow label="글꼴 크기" error={errors.editorFontSize}>
          <NumberField
            name="editorFontSize"
            saved={editor.fontSize}
            min={EDITOR_FONT_SIZE_MIN}
            max={EDITOR_FONT_SIZE_MAX}
            below="clamp"
            suffix="px"
            patch={(value) => ({ editorFontSize: value })}
          />
        </SettingsRow>
        <SettingsRow label="글꼴" error={errors.editorFontFamily}>
          <FontFamily saved={editor.fontFamily} />
        </SettingsRow>
        <SwitchRow
          name="editorCharCount"
          label="글자 수 표시"
          saved={editor.charCount}
          patch={(on) => ({ editorCharCount: on })}
        />
      </SettingsGroup>
    </>
  );
}
