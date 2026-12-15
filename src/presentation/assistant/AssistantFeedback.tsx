"use client";
import { useState } from "react";
import { api } from "@/presentation/shell/apiClient";

type State = "idle" | "sending" | "saved" | "error";

/**
 * Stage 27: a small "was this useful?" control under an assistant answer. It sends only the interaction id, the rating and an optional short
 * comment; the server accepts it only for the signed-in user's own turn. It is optional and never blocks using the answer.
 */
export function AssistantFeedback({ interactionId }: { interactionId: string }) {
  const [state, setState] = useState<State>("idle");
  const [comment, setComment] = useState("");
  const [showComment, setShowComment] = useState(false);
  const [message, setMessage] = useState("");

  const send = (rating: "helpful" | "not_helpful") => {
    if (state === "sending") return;
    setState("sending");
    const text = comment.trim();
    void api("POST", "/api/assistant/feedback", { interactionId, rating, ...(text === "" ? {} : { comment: text }) }).then((r) => {
      if (r.ok) { setState("saved"); setMessage(""); } else { setState("error"); setMessage(r.message); }
    });
  };

  if (state === "saved") return <p className="chat-feedback-saved" role="status">Thank you. Your feedback was saved.</p>;

  return (
    <div className="chat-feedback">
      <span className="chat-feedback-label">Was this helpful?</span>
      <button type="button" className="chat-feedback-btn" disabled={state === "sending"} onClick={() => send("helpful")}>Helpful</button>
      <button type="button" className="chat-feedback-btn" disabled={state === "sending"} onClick={() => send("not_helpful")}>Not helpful</button>
      <button type="button" className="chat-feedback-toggle" aria-expanded={showComment} onClick={() => setShowComment((v) => !v)}>{showComment ? "Hide comment" : "Add a comment"}</button>
      {showComment && <input className="chat-feedback-comment" type="text" maxLength={500} value={comment} placeholder="Optional: what was missing or wrong?" onChange={(e) => { setComment(e.target.value); if (state === "error") setState("idle"); }} />}
      {state === "error" && <span className="chat-feedback-error" role="alert">{message || "Your feedback could not be saved. Try again."}</span>}
    </div>
  );
}
