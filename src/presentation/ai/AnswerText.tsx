"use client";
import { useState } from "react";
import { api } from "@/presentation/shell/apiClient";

/**
 * Shows a text (an assistant answer) with an optional English ⇄ Amharic toggle. The Amharic text is translated on demand by the server and is
 * never stored; the English original stays authoritative and can always be shown again.
 */
export function AnswerText({ text, translatable }: { text: string; translatable: boolean }) {
  const [amharic, setAmharic] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = () => {
    if (busy) return;
    if (amharic !== null) { setShown(!shown); return; }
    setBusy(true); setError(null);
    void api<{ amharic: string }>("POST", "/api/assistant/translate", { text }).then((r) => {
      setBusy(false);
      if (r.ok) { setAmharic(r.data.amharic); setShown(true); }
      else setError(r.message);
    });
  };

  return (
    <div className="answer-text">
      <p className="chat-text" lang={shown && amharic ? "am" : undefined}>{shown && amharic ? amharic : text}</p>
      {translatable && (
        <div className="translate-row">
          <button type="button" className="translate-toggle" onClick={toggle} disabled={busy} aria-pressed={shown}>
            {busy ? "Translating…" : shown ? "English" : "አማርኛ"}
          </button>
          {error && <span className="chat-problem" role="alert">{error}</span>}
        </div>
      )}
    </div>
  );
}
