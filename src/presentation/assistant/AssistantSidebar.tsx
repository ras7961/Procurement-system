"use client";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { usePathname } from "next/navigation";
import { AnswerText } from "@/presentation/ai/AnswerText";
import { AssistantNextSteps } from "./AssistantNextSteps";
import { AssistantFeedback } from "./AssistantFeedback";
import { api } from "@/presentation/shell/apiClient";
import { useSession } from "@/presentation/shell/useSession";
import { historyFor, HISTORY_LIMIT, isSendKey, MAX_QUESTION, olderMessagesIgnored, questionProblem, type AssistantAnswer, type ChatMessage } from "./chat";

interface Badge { sectionHref: string; label: string; count: number }
interface WorkItem { sectionHref: string; href: string; title: string; updatedAt: string }
interface WorkInbox { badges: Badge[]; items: WorkItem[]; totalAwaiting: number; summary: string; refreshedAt: string }

type Briefing = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; data: WorkInbox } | { kind: "error" };

const PLAN_QUESTION = "Plan my day from the tenders, requests, bids, contracts and data I am allowed to see: what must I do today, and what is still left from before today?";

const startOfToday = (): number => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

const MIN_W = 320, MIN_H = 240, EDGE = 16, BOTTOM_GAP = 120;
const clampSize = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * Stage 18/23/24 as a panel: the role-based AI assistant lives in a collapsible chat sidebar on every page instead of a navbar link. It opens with
 * a deterministic "today's tasks / left from yesterday" briefing built from the user's own work inbox (no model involved), then answers questions
 * from the records the signed-in user may see. The conversation is kept in the browser only; the model can be wrong and can never decide anything.
 */
export function AssistantSidebar() {
  const me = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<Briefing>({ kind: "idle" });
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const nextId = useRef(1);
  const generation = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number; width: number; height: number } | null>(null);

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = dock.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    drag.current = { x: e.clientX, y: e.clientY, width: rect.width, height: rect.height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setSize({
      width: clampSize(d.width + (d.x - e.clientX), MIN_W, window.innerWidth - 2 * EDGE),
      height: clampSize(d.height + (d.y - e.clientY), MIN_H, window.innerHeight - BOTTOM_GAP),
    });
  };
  const endResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const resizeByKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = dock.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const step = e.shiftKey ? 60 : 20;
    let { width, height } = rect;
    if (e.key === "ArrowLeft") width += step;
    else if (e.key === "ArrowRight") width -= step;
    else if (e.key === "ArrowUp") height += step;
    else if (e.key === "ArrowDown") height -= step;
    else return;
    e.preventDefault();
    setSize({
      width: clampSize(width, MIN_W, window.innerWidth - 2 * EDGE),
      height: clampSize(height, MIN_H, window.innerHeight - BOTTOM_GAP),
    });
  };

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
    const asked: ChatMessage = { id: nextId.current++, role: "user", text: question };
    setProblem(null); setDraft(""); setBusy(true);
    setMessages([...base, asked]);
    void api<AssistantAnswer>("POST", "/api/assistant", { question, history: historyFor(base) }).then((r) => {
      if (generation.current !== askedAt) return;
      setBusy(false);
      const reply: ChatMessage = r.ok
        ? { id: nextId.current++, role: "assistant", text: r.data.answer, answer: r.data }
        : { id: nextId.current++, role: "assistant", text: r.message, failed: true, retryOf: question };
      setMessages((all) => [...all, reply]);
    });
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (!busy) send(draft, messages); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (isSendKey(e.nativeEvent)) { e.preventDefault(); submit(); } };
  const retry = (m: ChatMessage) => { if (busy || !m.retryOf) return; send(m.retryOf, messages.slice(0, -2)); };
  const newChat = () => { generation.current += 1; setMessages([]); setDraft(""); setProblem(null); setBusy(false); };
  const planDay = () => { if (!busy) send(PLAN_QUESTION, messages); };

  if (me === null || me === undefined || pathname === "/assistant" || pathname === "/account/password") return null;

  const data = briefing.kind === "ready" ? briefing.data : null;
  const cutoff = startOfToday();
  const leftover = data?.items.filter((item) => new Date(item.updatedAt).getTime() < cutoff) ?? [];
  const ignored = olderMessagesIgnored(messages);
  const lastIsFailed = messages.length > 0 && messages[messages.length - 1]!.failed === true;

  return (
    <>
      <button type="button" className="assistant-launcher" aria-expanded={open} aria-controls="assistant-dock" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">✦</span> Ask the AI
      </button>
      {open && (
        <aside
          id="assistant-dock"
          ref={dock}
          className={`assistant-dock${size ? " assistant-dock-resized" : ""}`}
          style={size ? ({ "--dock-w": `${size.width}px`, "--dock-h": `${size.height}px` } as CSSProperties) : undefined}
          role="complementary"
          aria-label="AI assistant"
        >
          <div
            className="assistant-dock-resizer"
            role="separator"
            aria-label="Resize the assistant panel"
            aria-orientation="horizontal"
            title="Drag to resize"
            tabIndex={0}
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onKeyDown={resizeByKey}
          />
          <header className="assistant-dock-head">
            <div>
              <p className="assistant-dock-title">AI assistant</p>
              <p className="assistant-dock-role">{me.roleName}</p>
            </div>
            <div className="assistant-dock-actions">
              <button type="button" className="assistant-dock-btn" onClick={newChat} disabled={messages.length === 0 && !busy}>New</button>
              <button type="button" className="assistant-dock-btn" aria-label="Minimise the assistant" title="Minimise (push down)" onClick={() => setOpen(false)}>▾</button>
            </div>
          </header>

          <div className="assistant-brief" aria-live="polite">
            <div className="assistant-brief-head">
              <p className="assistant-brief-title">Today&apos;s tasks</p>
              <button type="button" className="assistant-brief-plan" onClick={planDay} disabled={busy}>Plan my day with AI</button>
            </div>
            {(briefing.kind === "loading" || briefing.kind === "idle") && <p className="assistant-brief-note">Preparing your briefing…</p>}
            {briefing.kind === "error" && <p className="assistant-brief-note">Your briefing could not be loaded. Open the dashboard to see your work.</p>}
            {data && data.totalAwaiting === 0 && <p className="assistant-brief-note">{data.summary}</p>}
            {data && data.totalAwaiting > 0 && (
              <>
                <p className="assistant-brief-summary">{data.summary}</p>
                <ul className="assistant-brief-list">
                  {data.badges.slice(0, 4).map((b) => <li key={b.sectionHref}><a href={b.sectionHref}>{b.label}</a><span className="assistant-brief-count">{b.count}</span></li>)}
                </ul>
                {leftover.length > 0 && <p className="assistant-brief-left">Left from before today: {leftover.length} {leftover.length === 1 ? "item" : "items"}, e.g. {leftover[0]!.title}.</p>}
              </>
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
