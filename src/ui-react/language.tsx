import { CommandItem, CommandPalette } from "@develma/ui";
import { useEffect, useRef } from "react";

import type { LanguageInfo } from "../backend/types";
import { pickLanguage as plainPickLanguage } from "../ui/dialogs";
import { ask } from "./ask";

/** In the current language's entry, scrolls to it: the part picks the entry it opens on, but brings
 * it into view only when the keys opened it.
 * TODO(develma-ui): gone once the part does; 0.12.0 does not. */
function Current() {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    at.current?.closest("[role=menuitem]")?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <span ref={at} className="tn-detail">
      현재
    </span>
  );
}

function Languages({
  languages,
  currentId,
  answer,
}: {
  languages: LanguageInfo[];
  currentId: string | null;
  answer: (language: LanguageInfo | null) => void;
}) {
  return (
    <CommandPalette
      isOpen
      shortcut={null}
      aria-label="언어"
      placeholder="언어 검색"
      defaultFocusedKey={currentId ?? undefined}
      onOpenChange={() => answer(null)}
    >
      {languages.map((language) => (
        <CommandItem
          key={language.id}
          id={language.id}
          keywords={[...language.aliases, language.id]}
          onAction={() => answer(language)}
        >
          <span data-language-name>{language.aliases[0] ?? language.id}</span>
          {language.id === currentId ? <Current /> : null}
        </CommandItem>
      ))}
    </CommandPalette>
  );
}

/** `pickLanguage` of src/ui/dialogs.ts drawn with React. The part filters by the keywords: the
 * languages' ids and display names. */
export const pickLanguage = (
  languages: LanguageInfo[],
  currentId: string | null,
): Promise<LanguageInfo | null> =>
  ask<LanguageInfo | null>(
    (answer) => <Languages {...{ languages, currentId, answer }} />,
    () => plainPickLanguage(languages, currentId),
    { commandSearch: "언어 검색" },
  );
