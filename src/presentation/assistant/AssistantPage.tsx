"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AnswerText } from "@/presentation/ai/AnswerText";
import { AssistantNextSteps } from "./AssistantNextSteps";
import { AssistantFeedback } from "./AssistantFeedback";
import { AssistantHistoryPanel } from "./AssistantHistoryPanel";
import { api } from "@/presentation/shell/apiClient";
import { useSession } from "@/presentation/shell/useSession";
import { Btn, Page } from "@/presentation/shell/ui";
import { historyFor, HISTORY_LIMIT, isSendKey, MAX_QUESTION, olderMessagesIgnored, questionProblem, type AssistantAnswer, type ChatMessage } from "./chat";
import { useAssistantChat } from "./useAssistantChat";

export const SUGGESTIONS: Record<string, string[]> = {
  Administrator: ["What do I do to assign an approver for an award?", "Summarise the procurement requests waiting for action.", "Which contracts end soon?"],
  "Procurement Broker": ["What are the next steps after a tender closes?", "Which of my requests are waiting for review?", "Explain how an award gets approved."],
  Supplier: ["What is the status of my bids?", "What must I do before a tender deadline?", "How do I follow a contract after winning?"],
  "Evaluation Committee": ["What is my part in an evaluation?", "Explain how conflicts of interest are handled.", "Summarise the requirements of this tender."],
};

/**
 * Role-based AI assistant as a chat. The conversation is saved in this browser (localStorage) per user until New chat or Sign out, separate
 * from the floating sidebar; the server stores nothing. It answers from what the signed-in user may see (and, optionally, one tender or bid) and can never decide or change anything.
 */
export function AssistantPage({ tenderId, bidId }: { tenderId?: string; bidId?: string }) {
  const me = useSession();
  const { messages, setMessages, nextId, reset } = useAssistantChat(me?.userId, "page");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const generation = useRef(0); // bumped by "New chat" so a late answer to an old conversation is ignored
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [messages, busy]);
  useEffect(() => { const el = input.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; } }, [draft]);
  useEffect(() => { if (!busy) input.current?.focus(); }, [busy]);

  const send = (text: string, base: readonly ChatMessage[]) => {
    const issue = questionProblem(text);
    if (issue) { setProblem(issue); return; }
    const question = text.trim();
    const mine = generation.current;
    const asked: ChatMessage = { id: nextId(), role: "user", text: question };
    setProblem(null); setDraft(""); setBusy(true);
    setMessages([...base, asked]);
    void api<AssistantAnswer>("POST", "/api/assistant", { question, history: historyFor(base), ...(tenderId ? { tenderId } : {}), ...(bidId ? { bidId } : {}) }).then((r) => {
      if (generation.current !== mine) return;
      setBusy(false);
      const reply: ChatMessage = r.ok
        ? { id: nextId(), role: "assistant", text: r.data.answer, answer: r.data }
        : { id: nextId(), role: "assistant", text: r.message, failed: true, retryOf: question };
      setMessages((all) => [...all, reply]);
    });
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (!busy) send(draft, messages); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (isSendKey(e.nativeEvent)) { e.preventDefault(); submit(); } };
  const retry = (m: ChatMessage) => { if (busy || !m.retryOf) return; send(m.retryOf, messages.slice(0, -2)); }; // drop the failed reply and the question it answered, then ask again
  const newChat = () => { generation.current += 1; reset(); setDraft(""); setProblem(null); setBusy(false); };
  const starters = SUGGESTIONS[me?.roleName ?? ""] ?? [];
  const ignored = olderMessagesIgnored(messages);
  const lastIsFailed = messages.length > 0 && messages[messages.length - 1]!.failed === true;

  return (
    <Page title="AI assistant" intro="Chat about your work, how this system works, or one tender or bid you can open. Answers use only records you are allowed to see." actions={<Btn onClick={newChat} disabled={messages.length === 0 && !busy}>New chat</Btn>}>
      <p className="chat-notice" role="note">Advisory only. The assistant can be wrong and cannot approve, award, rank or change any score. Check important answers in the records. Your questions and answers are saved for you for 90 days so you can review and rate them; you can clear them below.</p>
      {(tenderId || bidId) && <p className="chat-focus">Focused on {tenderId ? "this tender" : ""}{tenderId && bidId ? " and " : ""}{bidId ? "this bid" : ""}. <Link href="/assistant">Clear</Link></p>}
      <section className="chat" aria-label="Conversation with the AI assistant">
        <div className="chat-log" ref={log} role="log" aria-live="polite" aria-relevant="additions">
          {messages.length === 0 && !busy && (
            <div className="chat-empty">
              <p className="chat-empty-title">How can I help{me?.roleName ? `, ${me.roleName}` : ""}?</p>
              <p className="chat-empty-hint">Ask a question below, or start with one of these.</p>
              <div className="chat-chips">{starters.map((s) => <button key={s} type="button" className="chat-chip" onClick={() => send(s, [])}>{s}</button>)}</div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`chat-row chat-row-${m.role}`}>
              <div className={`chat-msg chat-msg-${m.role}${m.failed ? " chat-msg-failed" : ""}`}>
                <span className="chat-who">{m.role === "user" ? "You" : "Assistant"}</span>
                <AnswerText text={m.text} translatable={m.role === "assistant" && !m.failed} />
                {m.answer && <AssistantNextSteps answer={m.answer} />}
                {m.answer?.interactionId && <AssistantFeedback interactionId={m.answer.interactionId} />}
                {m.failed && !busy && m === messages[messages.length - 1] && m.retryOf && <button type="button" className="chat-retry" onClick={() => retry(m)}>Try again</button>}
                {m.answer && (m.answer.observations.length > 0 || m.answer.sourcesUsed.length > 0) && (
                  <details className="chat-details">
                    <summary>Supporting points and sources</summary>
                    {m.answer.observations.length > 0 && <ul>{m.answer.observations.map((o, i) => <li key={i}>{o.statement}{o.sources[0]?.quote ? <blockquote>“{o.sources[0].quote}” <em>({o.sources[0].ref})</em></blockquote> : null}</li>)}</ul>}
                    <p className="chat-meta">Used: {m.answer.sourcesUsed.join(", ")} · Model: {m.answer.modelName}</p>
                  </details>
                )}
              </div>
            </div>
          ))}
          {ignored > 0 && <p className="chat-limit" role="note">The assistant reads only the last {HISTORY_LIMIT} messages of this chat, so {ignored === 1 ? "1 earlier message is" : `${ignored} earlier messages are`} no longer used. Press New chat if you need a fresh start.</p>}
          {busy && (
            <div className="chat-row chat-row-assistant"><div className="chat-msg chat-msg-assistant" role="status" aria-label="The assistant is thinking"><span className="chat-who">Assistant</span><span className="chat-typing" aria-hidden="true"><i /><i /><i /></span></div></div>
          )}
        </div>
        <form className="chat-composer" onSubmit={submit} noValidate>
          <label htmlFor="chat-input" className="sr-only">Your message</label>
          <textarea id="chat-input" ref={input} rows={1} maxLength={MAX_QUESTION} value={draft} placeholder="Type your question. Enter sends, Shift+Enter adds a line." disabled={busy} onChange={(e) => { setDraft(e.target.value); if (problem) setProblem(null); }} onKeyDown={onKey} />
          <button type="submit" className="btn btn-primary chat-send" disabled={busy || draft.trim().length === 0}>{busy ? "Thinking…" : "Send"}</button>
          <div className="chat-foot"><span role={problem ? "alert" : undefined} className={problem ? "chat-problem" : "chat-count"}>{problem ?? (draft.length > MAX_QUESTION - 100 ? `${draft.length}/${MAX_QUESTION}` : "")}</span>{lastIsFailed && <span className="chat-count">The last answer failed. Try again or ask something else.</span>}</div>
        </form>
      </section>
      <AssistantHistoryPanel />
    </Page>
  );
}
