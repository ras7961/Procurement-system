"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnswerText } from "@/presentation/ai/AnswerText";
import { AssistantNextSteps } from "./AssistantNextSteps";
import { AssistantFeedback } from "./AssistantFeedback";
import { api } from "@/presentation/shell/apiClient";
import { useSession } from "@/presentation/shell/useSession";
import { historyFor, HISTORY_LIMIT, isSendKey, MAX_QUESTION, olderMessagesIgnored, questionProblem, type AssistantAnswer, type ChatMessage } from "./chat";
import { useAssistantChat } from "./useAssistantChat";
import { loadPanelOpen, savePanelOpen } from "./chatStorage";

interface Badge { sectionHref: string; label: string; count: number }
interface WorkItem { sectionHref: string; href: string; title: string; updatedAt: string }
interface WorkInbox { badges: Badge[]; items: WorkItem[]; totalAwaiting: number; summary: string; refreshedAt: string }

type Briefing = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; data: WorkInbox } | { kind: "error" };

const PLAN_QUESTION = "Plan my day from the tenders, requests, bids, contracts and data I am allowed to see: what must I do today, and what is still left from before today?";

const startOfToday = (): number => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

/**
 * Stage 18/23/24 as a panel: the role-based AI assistant lives in a collapsible chat sidebar on every page instead of a navbar link. It opens with
 * a deterministic "today's tasks / left from yesterday" briefing built from the user's own work inbox (no model involved), then answers questions
 * from the records the signed-in user may see. The conversation is saved in this browser (localStorage) per user until New or Sign out, separate
 * from the full assistant page; the model can be wrong and can never decide anything.
 */
export function AssistantSidebar() {
  const me = useSession();
  const pathname = usePathname();
  const userId = me?.userId ?? null;
  const [open, setOpen] = useState(false);
  const { messages, setMessages, nextId, reset } = useAssistantChat(me?.userId, "sidebar");
  const restoredForUser = useRef<string | null>(null);

  useEffect(() => {
    if (userId === null || restoredForUser.current === userId) return;
    restoredForUser.current = userId;
    setOpen(loadPanelOpen(userId));
  }, [userId]);

  const setPanelOpen = useCallback((next: boolean) => {
    setOpen(next);
    if (userId !== null) savePanelOpen(userId, next);
  }, [userId]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<Briefing>({ kind: "idle" });
  const [briefOpen, setBriefOpen] = useState(true);
  const generation = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [messages, busy, briefing]);
  useEffect(() => { const el = input.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 140)}px`; } }, [draft]);
  useEffect(() => { if (open && !busy) input.current?.focus(); }, [open, busy]);

  const mine = me !== null && me !== undefined;
  useEffect(() => {
    if (!open || !mine) return;
    let active = true;
    void api<WorkInbox>("GET", "/api/work").then((r) => {
      if (active) setBriefing(r.ok ? { kind: "ready", data: r.data } : { kind: "error" });
    });
    return () => { active = false; };
  }, [open, mine, me?.userId]);

  const send = (text: string, base: readonly ChatMessage[]) => {
    const issue = questionProblem(text);
    if (issue) { setProblem(issue); return; }
    const question = text.trim();
    const askedAt = generation.current;
    const asked: ChatMessage = { id: nextId(), role: "user", text: question };
    setProblem(null); setDraft(""); setBusy(true);
    setMessages([...base, asked]);
    setBriefOpen(false);
    void api<AssistantAnswer>("POST", "/api/assistant", { question, history: historyFor(base) }).then((r) => {
      if (generation.current !== askedAt) return;
      setBusy(false);
      const reply: ChatMessage = r.ok
        ? { id: nextId(), role: "assistant", text: r.data.answer, answer: r.data }
        : { id: nextId(), role: "assistant", text: r.message, failed: true, retryOf: question };
      setMessages((all) => [...all, reply]);
    });
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (!busy) send(draft, messages); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (isSendKey(e.nativeEvent)) { e.preventDefault(); submit(); } };
  const retry = (m: ChatMessage) => { if (busy || !m.retryOf) return; send(m.retryOf, messages.slice(0, -2)); };
  const newChat = () => { generation.current += 1; reset(); setDraft(""); setProblem(null); setBusy(false); setBriefOpen(true); };
  const planDay = () => { if (!busy) send(PLAN_QUESTION, messages); };

  if (me === null || me === undefined || pathname === "/assistant" || pathname === "/account/password") return null;

  const data = briefing.kind === "ready" ? briefing.data : null;
  const cutoff = startOfToday();
  const leftover = data?.items.filter((item) => new Date(item.updatedAt).getTime() < cutoff) ?? [];
  const ignored = olderMessagesIgnored(messages);
  const lastIsFailed = messages.length > 0 && messages[messages.length - 1]!.failed === true;

  return (
    <>
      <button type="button" className="assistant-launcher" aria-expanded={open} aria-controls="assistant-dock" onClick={() => setPanelOpen(!open)}>
        <span aria-hidden="true">✦</span> Ask the AI
      </button>
      {open && (
        <aside
          id="assistant-dock"
          className="assistant-dock"
          role="complementary"
          aria-label="AI assistant"
        >
          <header className="assistant-dock-head">
            <div>
              <p className="assistant-dock-title">AI assistant</p>
              <p className="assistant-dock-role">{me.roleName}</p>
            </div>
            <div className="assistant-dock-actions">
              <button type="button" className="assistant-dock-btn" onClick={newChat} disabled={messages.length === 0 && !busy}>New</button>
              <button type="button" className="assistant-dock-btn" aria-label="Minimise the assistant" title="Minimise (push down)" onClick={() => setPanelOpen(false)}>▾</button>
            </div>
          </header>

          <div className={`assistant-brief${briefOpen ? "" : " assistant-brief-collapsed"}`} aria-live="polite">
            <div className="assistant-brief-head">
              <button type="button" className="assistant-brief-toggle" aria-expanded={briefOpen} aria-controls="assistant-brief-body" onClick={() => setBriefOpen((v) => !v)}>
                <span className="assistant-brief-title">Today&apos;s tasks</span>
                {!briefOpen && data && data.totalAwaiting > 0 && <span className="assistant-brief-pill">{data.totalAwaiting} waiting</span>}
                <span className="assistant-brief-caret" aria-hidden="true">{briefOpen ? "▾" : "▸"}</span>
              </button>
              <button type="button" className="assistant-brief-plan" onClick={planDay} disabled={busy}>Plan my day with AI</button>
            </div>
            {briefOpen && (
              <div id="assistant-brief-body" className="assistant-brief-body">
                {(briefing.kind === "loading" || briefing.kind === "idle") && <p className="assistant-brief-note">Preparing your briefing…</p>}
                {briefing.kind === "error" && <p className="assistant-brief-note">Your briefing could not be loaded. Open the dashboard to see your work.</p>}
                {data && data.totalAwaiting === 0 && <p className="assistant-brief-note">{data.summary}</p>}
                {data && data.totalAwaiting > 0 && (
                  <>
                    <p className="assistant-brief-summary">{data.summary}</p>
                    <ul className="assistant-brief-list">
                      {data.badges.slice(0, 4).map((b) => <li key={b.sectionHref}><Link href={b.sectionHref}>{b.label}</Link><span className="assistant-brief-count">{b.count}</span></li>)}
                    </ul>
                    {leftover.length > 0 && <p className="assistant-brief-left">Left from before today: {leftover.length} {leftover.length === 1 ? "item" : "items"}, e.g. {leftover[0]!.title}.</p>}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="chat-log assistant-dock-log" ref={log} role="log" aria-live="polite" aria-relevant="additions">
            {messages.length === 0 && !busy && (
              <div className="chat-empty">
                <p className="chat-empty-hint">Ask about your work, or let the assistant plan your day from the records you can see.</p>
                <div className="chat-chips">
                  <button type="button" className="chat-chip" onClick={planDay}>What should I do today?</button>
                  <button type="button" className="chat-chip" onClick={() => send("Summarise the tenders and requests I can act on.", [])}>Summarise my work</button>
                  <button type="button" className="chat-chip" onClick={() => send("What is still open from before today?", [])}>What is left from yesterday?</button>
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`chat-row chat-row-${m.role}`}>
                <div className={`chat-msg chat-msg-${m.role}${m.failed ? " chat-msg-failed" : ""}`}>
                  <span className="chat-who">{m.role === "user" ? "You" : "Assistant"}</span>
                  <AnswerText text={m.text} translatable={m.role === "assistant" && !m.failed} />
                  {m.answer && <AssistantNextSteps answer={m.answer} />}
                  {m.answer?.interactionId && <AssistantFeedback interactionId={m.answer.interactionId} />}
                  {m.answer && (m.answer.observations.length > 0 || m.answer.sourcesUsed.length > 0) && (
                    <details className="chat-details">
                      <summary>Supporting points and sources</summary>
                      {m.answer.observations.length > 0 && <ul>{m.answer.observations.map((o, i) => <li key={i}>{o.statement}{o.sources[0]?.quote ? <blockquote>“{o.sources[0].quote}” <em>({o.sources[0].ref})</em></blockquote> : null}</li>)}</ul>}
                      <p className="chat-meta">Used: {m.answer.sourcesUsed.join(", ")} · Model: {m.answer.modelName}</p>
                    </details>
                  )}
                  {m.failed && !busy && m === messages[messages.length - 1] && m.retryOf && <button type="button" className="chat-retry" onClick={() => retry(m)}>Try again</button>}
                </div>
              </div>
            ))}
            {ignored > 0 && <p className="chat-limit" role="note">Only the last {HISTORY_LIMIT} messages are read. Press New for a fresh start.</p>}
            {busy && (
              <div className="chat-row chat-row-assistant"><div className="chat-msg chat-msg-assistant" role="status" aria-label="The assistant is thinking"><span className="chat-who">Assistant</span><span className="chat-typing" aria-hidden="true"><i /><i /><i /></span></div></div>
            )}
          </div>

          <form className="chat-composer assistant-dock-composer" onSubmit={submit} noValidate>
            <label htmlFor="assistant-dock-input" className="sr-only">Your message</label>
            <textarea id="assistant-dock-input" ref={input} rows={1} maxLength={MAX_QUESTION} value={draft} placeholder="Ask the assistant…" disabled={busy} onChange={(e) => { setDraft(e.target.value); if (problem) setProblem(null); }} onKeyDown={onKey} />
            <button type="submit" className="btn btn-primary chat-send" disabled={busy || draft.trim().length === 0}>{busy ? "…" : "Send"}</button>
            <div className="chat-foot"><span role={problem ? "alert" : undefined} className={problem ? "chat-problem" : "chat-count"}>{problem ?? (draft.length > MAX_QUESTION - 100 ? `${draft.length}/${MAX_QUESTION}` : "")}</span>{lastIsFailed && <span className="chat-count">The last answer failed. Try again.</span>}</div>
          </form>
        </aside>
      )}
    </>
  );
}
