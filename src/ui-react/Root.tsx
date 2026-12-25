import { UIProvider, UIScope } from "@develma/ui";
import type { ReactNode } from "react";
import { I18nProvider } from "react-aria-components";

/** A setting goes back to its default with 「초기화」, as everywhere in the app. */
const LABELS = { reset: "초기화" };

/** What every React part sits in. The density goes on the part's own box, not on `<html>`: it is
 * also how styles.css tells a React part from the rest (`[data-ui-density]`). */
export function Root({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <I18nProvider locale="ko-KR">
      <UIScope density="compact" lock className={className}>
        <UIProvider toastRegion={false} labels={LABELS}>
          {children}
        </UIProvider>
      </UIScope>
    </I18nProvider>
  );
}
