import { NativeSelect, SettingsRow, Switch, TextInput } from "@develma/ui";
import { createContext, type ReactNode, use, useRef, useState } from "react";

import type { SettingsPatch } from "../../backend/types";
import { isSubmitEnter } from "../../ui/dialogs";
import { useStore } from "../store";
import type { SettingsState, SettingsStore } from "./settings-store";

const SettingsContext = createContext<SettingsStore | null>(null);
export const SettingsProvider = SettingsContext;

export function useSettings(): { store: SettingsStore; state: SettingsState } {
  const store = use(SettingsContext)!;
  return { store, state: useStore(store) };
}

/** `saved`, or the value picked since: a switch turns as it is pressed, not once the backend has
 * answered, and a read of the settings from before its save does not turn it back. Held until the
 * settings are read again after the save, or the save fails. */
export function usePicked<T>(
  saved: T,
  save: (value: T) => Promise<boolean>,
): [T, (value: T) => void] {
  const { store, state } = useSettings();
  /** `at`: the settings on show as the save went through; undefined until it has. */
  const [picked, setPicked] = useState<{ value: T; at?: SettingsState["loaded"] } | null>(null);
  const pick = (value: T) => {
    const mine = { value };
    setPicked(mine);
    void save(value).then((ok) =>
      setPicked((now) => (now !== mine ? now : ok ? { value, at: store.get().loaded } : null)),
    );
  };
  const held = picked && (picked.at === undefined || picked.at === state.loaded);
  return [held ? picked.value : saved, pick];
}

export function SwitchRow({
  name,
  label,
  saved,
  patch,
}: {
  name: string;
  label: string;
  saved: boolean;
  patch: (on: boolean) => SettingsPatch;
}) {
  const { store, state } = useSettings();
  const [on, pick] = usePicked(saved, (value) => store.save(name, patch(value)));
  return (
    <SettingsRow label={label} error={state.errors[name]}>
      <Switch name={name} isSelected={on} onChange={pick} />
    </SettingsRow>
  );
}

export function SelectRow({
  name,
  label,
  description,
  saved,
  patch,
  children,
}: {
  name: string;
  label: string;
  description?: string;
  saved: string;
  patch: (value: string) => SettingsPatch;
  children: ReactNode;
}) {
  const { store, state } = useSettings();
  const [value, pick] = usePicked(saved, (next) => store.save(name, patch(next)));
  return (
    <SettingsRow label={label} description={description} error={state.errors[name]}>
      <NativeSelect name={name} value={value} onChange={(event) => pick(event.target.value)}>
        {children}
      </NativeSelect>
    </SettingsRow>
  );
}

/** A field typed into and saved whole. `saved` is what it goes by: input differing from it is an
 * edit not saved yet, which another setting's change must not wipe. */
export function useTyped(saved: string): {
  value: string;
  /** The last value saved, or sent to be. */
  synced(): string;
  type(value: string): void;
  /** Sends `value` with `save`, taken as saved at once: Enter and the blur after it send it once. A
   * save that fails gives the field its saved value back, so the same value goes out again on the
   * next Enter. */
  send(value: string, save: () => Promise<boolean>): void;
} {
  const { loaded } = useSettings().state;
  const synced = useRef(saved);
  const [value, setValue] = useState(saved);
  const [seen, setSeen] = useState(loaded);
  // Each read, the same value again too: a save that failed may have been made elsewhere since.
  if (seen !== loaded) {
    setSeen(loaded);
    if (value === synced.current || value.trim() === saved) setValue(saved);
    synced.current = saved;
  }
  return {
    value,
    synced: () => synced.current,
    type: setValue,
    send(next, save) {
      const before = synced.current;
      synced.current = next;
      setValue(next);
      void save().then((ok) => {
        if (!ok && synced.current === next) synced.current = before;
      });
    },
  };
}

/** A whole number between `min` and `max`, saved on Enter or on leaving the field. Empty or not a
 * number, it goes back to the saved value and nothing is sent; below `min` it is brought up to it,
 * or goes back too (`below: "revert"`) where a small number would not be what was meant. Not
 * `NumberInput`, which always brings it up: a 0 typed for 「never」 would save 1 day
 * and empty the trash of everything older. */
export function NumberField({
  name,
  saved,
  min,
  max,
  below,
  patch,
  disabled,
  suffix,
}: {
  name: string;
  saved: number;
  min: number;
  max: number;
  below: "clamp" | "revert";
  patch: (value: number) => SettingsPatch;
  disabled?: boolean;
  suffix?: string;
}) {
  const { store } = useSettings();
  const field = useTyped(String(saved));
  const commit = () => {
    const typed = field.value.trim() === "" ? NaN : Math.round(Number(field.value));
    if (!Number.isFinite(typed) || (below === "revert" && typed < min))
      return field.type(field.synced());
    const value = String(Math.min(max, Math.max(min, typed)));
    if (value === field.synced()) {
      store.clear(name);
      return field.type(value);
    }
    field.send(value, () => store.save(name, patch(Number(value))));
  };
  return (
    <TextInput
      type="number"
      className="tn-number"
      {...{ name, min, max, step: 1, disabled, suffix }}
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
