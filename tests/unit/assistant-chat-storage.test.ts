import { describe, expect, it } from "vitest";
import type { AssistantAnswer, ChatMessage } from "@/presentation/assistant/chat";
import {
  ASSISTANT_CHAT_KEY_PREFIX,
  ASSISTANT_PANEL_KEY_PREFIX,
  MAX_STORED_MESSAGES,
  chatSnapshot,
  chatStorageKey,
  clearAllChats,
  clearChat,
  loadChat,
  loadPanelOpen,
  nextMessageId,
  panelStorageKey,
  restoreMessages,
  saveChat,
  savePanelOpen,
  subscribeChat,
  updateChat,
  type StorageLike,
} from "@/presentation/assistant/chatStorage";

class FakeStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  get length() { return this.map.size; }
  key(index: number) { return Array.from(this.map.keys())[index] ?? null; }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
}

const answer: AssistantAnswer = {
  answer: "Check the tender.",
  nextSteps: [{ label: "Open tenders", where: "Tenders", href: "/tenders", priority: "now", dueHint: null }],
  blockers: [],
  sourcesUsed: ["RECORDS.tenders"],
  observations: [{ statement: "One tender is open.", sources: [{ ref: "tender:1", quote: "Open" }] }],
  modelName: "test-model",
  notice: "Advisory only.",
  interactionId: "i-1",
};

const msg = (id: number, role: "user" | "assistant", text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role, text, ...extra });

describe("assistant chat storage", () => {
  it("keys the transcript by user and view", () => {
    expect(chatStorageKey("u1", "sidebar")).toBe(`${ASSISTANT_CHAT_KEY_PREFIX}:sidebar:u1`);
    expect(chatStorageKey("u1", "page")).toBe(`${ASSISTANT_CHAT_KEY_PREFIX}:page:u1`);
    expect(chatStorageKey("u1", "sidebar")).not.toBe(chatStorageKey("u2", "sidebar"));
    expect(chatStorageKey("u1", "sidebar")).not.toBe(chatStorageKey("u1", "page"));
  });

  it("saves and restores messages, including structured answers, failures and retry text", () => {
    const storage = new FakeStorage();
    const conversation = [
      msg(1, "user", "What is open?"),
      msg(2, "assistant", answer.answer, { answer }),
      msg(3, "user", "Again"),
      msg(4, "assistant", "Network down", { failed: true, retryOf: "Again" }),
    ];
    expect(saveChat("u1", "page", conversation, storage)).toBe(true);
    expect(loadChat("u1", "page", storage)).toEqual(conversation);
  });

  it("keeps the sidebar and full page transcripts separate", () => {
    const storage = new FakeStorage();
    saveChat("u1", "sidebar", [msg(1, "user", "sidebar question"), msg(2, "assistant", "sidebar answer")], storage);
    saveChat("u1", "page", [msg(1, "user", "page question"), msg(2, "assistant", "page answer")], storage);
    expect(loadChat("u1", "sidebar", storage).map((m) => m.text)).toEqual(["sidebar question", "sidebar answer"]);
    expect(loadChat("u1", "page", storage).map((m) => m.text)).toEqual(["page question", "page answer"]);
    clearChat("u1", "sidebar", storage);
    expect(loadChat("u1", "sidebar", storage)).toEqual([]);
    expect(loadChat("u1", "page", storage).map((m) => m.text)).toEqual(["page question", "page answer"]);
  });

  it("isolates users so another account never sees a previous transcript", () => {
    const storage = new FakeStorage();
    saveChat("u1", "sidebar", [msg(1, "user", "private")], storage);
    expect(loadChat("u2", "sidebar", storage)).toEqual([]);
  });

  it("returns nothing for corrupt, wrong-version or malformed data and drops invalid entries", () => {
    const storage = new FakeStorage();
    const key = chatStorageKey("u1", "page");
    storage.setItem(key, "{not json");
    expect(loadChat("u1", "page", storage)).toEqual([]);
    storage.setItem(key, JSON.stringify({ v: 2, messages: [msg(1, "user", "x")] }));
    expect(loadChat("u1", "page", storage)).toEqual([]);
    storage.setItem(key, JSON.stringify({ v: 1, messages: "no" }));
    expect(loadChat("u1", "page", storage)).toEqual([]);
    storage.setItem(key, JSON.stringify({
      v: 1,
      messages: [null, { id: "1", role: "user", text: "x" }, { id: 2, role: "system", text: "x" }, { id: 3, role: "user", text: 5 }, msg(4, "user", "kept"), { id: 5, role: "assistant", text: "bad answer", answer: { answer: 1 } }],
    }));
    expect(loadChat("u1", "page", storage)).toEqual([
      msg(4, "user", "kept"),
      { id: 5, role: "assistant", text: "bad answer" },
    ]);
  });

  it("turns an unanswered trailing question into a failed reply with Try again text", () => {
    const storage = new FakeStorage();
    saveChat("u1", "sidebar", [msg(1, "user", "First"), msg(2, "assistant", "Answer"), msg(3, "user", "Second")], storage);
    const restored = loadChat("u1", "sidebar", storage);
    expect(restored).toHaveLength(4);
    expect(restored[3]).toMatchObject({ id: 4, role: "assistant", failed: true, retryOf: "Second" });
    expect(restored[3]!.text).toMatch(/Try again/);
  });

  it("keeps completed conversations unchanged and gives the next free id", () => {
    const done = [msg(1, "user", "Q"), msg(2, "assistant", "A")];
    expect(restoreMessages(done)).toEqual(done);
    expect(restoreMessages([])).toEqual([]);
    expect(nextMessageId([])).toBe(1);
    expect(nextMessageId(done)).toBe(3);
  });

  it("removes the stored key when the conversation is empty", () => {
    const storage = new FakeStorage();
    saveChat("u1", "page", [msg(1, "user", "Q")], storage);
    expect(storage.getItem(chatStorageKey("u1", "page"))).not.toBeNull();
    expect(saveChat("u1", "page", [], storage)).toBe(true);
    expect(storage.getItem(chatStorageKey("u1", "page"))).toBeNull();
  });

  it("caps the stored transcript to the newest messages", () => {
    const storage = new FakeStorage();
    const many = Array.from({ length: MAX_STORED_MESSAGES + 8 }, (_, i) => msg(i + 1, i % 2 === 0 ? "user" : "assistant", `m${i + 1}`));
    saveChat("u1", "page", many, storage);
    const restored = loadChat("u1", "page", storage);
    expect(restored).toHaveLength(MAX_STORED_MESSAGES);
    expect(restored[0]!.id).toBe(9);
    expect(restored[restored.length - 1]!.id).toBe(many[many.length - 1]!.id);
  });

  it("caps very large transcripts by size, keeping the newest messages", () => {
    const storage = new FakeStorage();
    const huge = Array.from({ length: 30 }, (_, i) => msg(i + 1, i % 2 === 0 ? "user" : "assistant", "x".repeat(50_000)));
    saveChat("u1", "page", huge, storage);
    const restored = loadChat("u1", "page", storage);
    expect(restored.length).toBeGreaterThan(0);
    expect(restored.length).toBeLessThan(30);
    expect(restored[restored.length - 1]!.id).toBe(30);
    expect(restored[0]!.id).toBe(30 - restored.length + 1);
  });

  it("clears every assistant transcript on sign out without touching unrelated storage", () => {
    const storage = new FakeStorage();
    saveChat("u1", "sidebar", [msg(1, "user", "a")], storage);
    saveChat("u1", "page", [msg(1, "user", "b")], storage);
    saveChat("u2", "sidebar", [msg(1, "user", "c")], storage);
    storage.setItem("unrelated", "keep");
    expect(clearAllChats(storage)).toBe(3);
    expect(storage.getItem("unrelated")).toBe("keep");
    expect(loadChat("u1", "sidebar", storage)).toEqual([]);
    expect(loadChat("u1", "page", storage)).toEqual([]);
    expect(loadChat("u2", "sidebar", storage)).toEqual([]);
  });

  it("keeps one stable snapshot per conversation and notifies subscribers on updates", () => {
    let calls = 0;
    const unsubscribe = subscribeChat("store-u1", "page", () => { calls += 1; });
    const before = chatSnapshot("store-u1", "page");
    expect(chatSnapshot("store-u1", "page")).toBe(before);
    updateChat("store-u1", "page", [msg(1, "user", "hello")]);
    expect(calls).toBe(1);
    expect(chatSnapshot("store-u1", "page")).not.toBe(before);
    expect(chatSnapshot("store-u1", "page").map((m) => m.text)).toEqual(["hello"]);
    updateChat("store-u1", "page", (current) => [...current, msg(2, "assistant", "hi")]);
    expect(calls).toBe(2);
    expect(chatSnapshot("store-u1", "page").map((m) => m.text)).toEqual(["hello", "hi"]);
    unsubscribe();
    updateChat("store-u1", "page", []);
    expect(calls).toBe(2);
    expect(chatSnapshot("store-u1", "page")).toEqual([]);
  });

  it("remembers whether the floating panel was left open, per user, until sign out", () => {
    const storage = new FakeStorage();
    expect(panelStorageKey("u1")).toBe(`${ASSISTANT_PANEL_KEY_PREFIX}:u1`);
    expect(loadPanelOpen("u1", storage)).toBe(false);
    expect(savePanelOpen("u1", true, storage)).toBe(true);
    expect(loadPanelOpen("u1", storage)).toBe(true);
    expect(loadPanelOpen("u2", storage)).toBe(false);
    expect(clearAllChats(storage)).toBe(1);
    expect(storage.getItem(panelStorageKey("u1"))).toBeNull();
    expect(loadPanelOpen("u1", storage)).toBe(false);
    expect(savePanelOpen("u1", false, storage)).toBe(true);
    expect(storage.getItem(panelStorageKey("u1"))).toBeNull();
  });

  it("clears the open panel flag together with the transcripts on sign out", () => {
    const storage = new FakeStorage();
    saveChat("u1", "sidebar", [msg(1, "user", "a")], storage);
    savePanelOpen("u1", true, storage);
    storage.setItem("unrelated", "keep");
    expect(clearAllChats(storage)).toBe(2);
    expect(storage.getItem("unrelated")).toBe("keep");
    expect(loadChat("u1", "sidebar", storage)).toEqual([]);
    expect(loadPanelOpen("u1", storage)).toBe(false);
  });

  it("never throws when the browser refuses storage access", () => {
    const failing: StorageLike = {
      get length(): number { throw new Error("denied"); },
      key() { throw new Error("denied"); },
      getItem() { throw new Error("denied"); },
      setItem() { throw new Error("denied"); },
      removeItem() { throw new Error("denied"); },
    };
    expect(loadChat("u1", "page", failing)).toEqual([]);
    expect(saveChat("u1", "page", [msg(1, "user", "Q")], failing)).toBe(false);
    expect(() => clearChat("u1", "page", failing)).not.toThrow();
    expect(clearAllChats(failing)).toBe(0);
    expect(loadChat("u1", "page", null)).toEqual([]);
    expect(saveChat("u1", "page", [msg(1, "user", "Q")], null)).toBe(false);
    expect(loadPanelOpen("u1", failing)).toBe(false);
    expect(savePanelOpen("u1", true, failing)).toBe(false);
    expect(loadPanelOpen("u1", null)).toBe(false);
  });
});
