import { Button, ConfirmDialog, Dialog, TextInput } from "@develma/ui";
import { useRef, useState } from "react";

import { PLAIN_QUESTIONS, type Questions, type UnsavedChoice } from "../ui/dialogs";
import { ask } from "./ask";

function Prompt({
  title,
  initial,
  okLabel,
  answer,
}: {
  title: string;
  initial: string;
  okLabel: string;
  answer: (value: string | null) => void;
}) {
  const [typed, setTyped] = useState(initial);
  const selected = useRef(false);
  return (
    <ConfirmDialog
      isOpen
      title={title}
      confirmLabel={okLabel}
      isConfirmDisabled={typed.trim() === ""}
      onConfirm={() => answer(typed)}
      onOpenChange={() => answer(null)}
    >
      <TextInput
        aria-label={title}
        spellCheck={false}
        value={typed}
        // Select the name without its extension, the part people usually change.
        onFocus={({ target }) => {
          if (selected.current) return;
          selected.current = true;
          const dot = target.value.lastIndexOf(".");
          target.setSelectionRange(0, dot > 0 ? dot : target.value.length);
        }}
        onChange={(event) => setTyped(event.target.value)}
      />
    </ConfirmDialog>
  );
}

/** The questions of src/ui/dialogs.ts drawn with React: the same promises. */
export const REACT_QUESTIONS: Questions = {
  confirm: (message, okLabel, tone, detail) =>
    ask<boolean>(
      (answer) => (
        <ConfirmDialog
          isOpen
          tone={tone}
          title={message}
          description={detail}
          confirmLabel={okLabel}
          onConfirm={() => answer(true)}
          onOpenChange={() => answer(false)}
        />
      ),
      () => PLAIN_QUESTIONS.confirm(message, okLabel, tone, detail),
    ),
  askUnsaved: (name) =>
    ask<UnsavedChoice>(
      (answer) => (
        <Dialog
          isOpen
          size="md"
          title={`‘${name}’의 변경 사항을 저장할까요?`}
          onOpenChange={() => answer("cancel")}
          footer={
            <div className="tn-unsaved">
              <Button color="danger" className="tn-apart" onClick={() => answer("discard")}>
                변경 사항 버리기
              </Button>
              <Button color="neutral" onClick={() => answer("cancel")}>
                취소
              </Button>
              <Button autoFocus onClick={() => answer("save")}>
                저장
              </Button>
            </div>
          }
        >
          저장하지 않으면 변경 사항이 사라집니다.
        </Dialog>
      ),
      () => PLAIN_QUESTIONS.askUnsaved(name),
    ),
  promptText: (title, initial, okLabel) =>
    ask<string | null>(
      (answer) => <Prompt {...{ title, initial, okLabel, answer }} />,
      () => PLAIN_QUESTIONS.promptText(title, initial, okLabel),
    ),
};
