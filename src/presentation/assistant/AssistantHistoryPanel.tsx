"use client";
import { useEffect, useState } from "react";
import { api } from "@/presentation/shell/apiClient";
import { AssistantFeedback } from "./AssistantFeedback";

interface SavedFeedback { rating: "helpful" | "not_helpful"; comment: string | null; at: string }
interface SavedTurn { interactionId: string; role: string; question: string; answer: string; sourcesUsed: string[]; nextStepsCount: number; createdAt: string; feedback: SavedFeedback | null }

/**
 * Stage 27: the signed-in user's own saved turns, shown on request. They are kept for 90 days, only the owner can read them, and the owner can
 * clear them. Rating an old answer uses the same control as a live one. This panel never shows another user's turns and never affects a record.
 */
export function AssistantHistoryPanel() {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [turns, setTurns] = useState<SavedTurn[]>([]);
  const [retentionDays, setRetentionDays] = useState(90);
  const [cleared, setCleared] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api<{ interactions: SavedTurn[]; retentionDays: number }>("GET", "/api/assistant/history").then((r) => {
      if (!active) return;
      if (r.ok) { setTurns(r.data.interactions); setRetentionDays(r.data.retentionDays); setState("ready"); } else { setMessage(r.message); setState("error"); }
    });
    return () => { active = false; };
  }, []);

  const clear = () => {
    if (busy) return;
    if (!window.confirm("Delete all your saved assistant history? This cannot be undone.")) return;
    setBusy(true);
    void api<{ deleted: number }>("DELETE", "/api/assistant/history").then((r) => {
      setBusy(false);
      if (r.ok) { setTurns([]); setCleared(r.data.deleted); setState("ready"); } else { setMessage(r.message); setState("error"); }
    });
  };

  return (
    <section className="chat-history" aria-label="Your saved assistant history">
      <details>
        <summary>Your saved history (last {retentionDays} days)</summary>
        <p className="chat-history-note">
          Only you can see these. They are deleted automatically after {retentionDays} days, and you can clear them now.{" "}
          <button type="button" className="chat-history-clear" disabled={busy || turns.length === 0} onClick={clear}>{busy ? "Clearing…" : "Clear saved history"}</button>
        </p>
        {state === "loading" && <p className="chat-history-note">Loading your saved answers…</p>}
        {state === "error" && <p className="chat-history-note" role="alert">{message ?? "Your saved history could not be loaded."}</p>}
        {state === "ready" && turns.length === 0 && <p className="chat-history-note">{cleared === null ? "You have no saved answers yet." : `Cleared ${cleared} saved ${cleared === 1 ? "turn" : "turns"}.`}</p>}
        {turns.length > 0 && (
          <ol className="chat-history-list">
            {turns.map((t) => (
              <li key={t.interactionId} className="chat-history-item">
                <p className="chat-history-q">{t.question}</p>
                <p className="chat-history-a">{t.answer}</p>
                <p className="chat-history-meta">{new Date(t.createdAt).toLocaleString()} · {t.nextStepsCount} {t.nextStepsCount === 1 ? "next step" : "next steps"}{t.sourcesUsed.length > 0 ? ` · ${t.sourcesUsed.length} sources` : ""}</p>
                {t.feedback ? <p className="chat-history-rated">Rated {t.feedback.rating === "helpful" ? "helpful" : "not helpful"}.{t.feedback.comment ? ` “${t.feedback.comment}”` : ""}</p> : <AssistantFeedback interactionId={t.interactionId} />}
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}
