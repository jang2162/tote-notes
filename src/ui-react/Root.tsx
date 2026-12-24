import { UIProvider, UIScope } from "@develma/ui";
import type { ReactNode } from "react";
import { I18nProvider } from "react-aria-components";

/** What every React part sits in. The density goes on the part's own box, not on `<html>`: it is
 * also how styles.css tells a React part from the rest (`[data-ui-density]`). */
export function Root({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <I18nProvider locale="ko-KR">
      <UIScope density="compact" lock className={className}>
        <UIProvider toastRegion={false}>{children}</UIProvider>
      </UIScope>
    </I18nProvider>
  );
}
