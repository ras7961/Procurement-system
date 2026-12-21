import type { AssistantAnswer, ChatMessage } from "./chat";

export type ChatScope = "sidebar" | "page";

export const ASSISTANT_CHAT_KEY_PREFIX = "procurement.assistant.chat.v1";
export const ASSISTANT_PANEL_KEY_PREFIX = "procurement.assistant.panel.v1";
export const MAX_STORED_MESSAGES = 100;
export const MAX_STORED_CHARS = 1_000_000;

const STORAGE_VERSION = 1;
const chatSnapshots = new Map<string, ChatMessage[]>();
const chatListeners = new Map<string, Set<() => void>>();

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function chatStorageKey(userId: string, scope: ChatScope): string {
  return `${ASSISTANT_CHAT_KEY_PREFIX}:${scope}:${userId}`;
}

export function panelStorageKey(userId: string): string {
  return `${ASSISTANT_PANEL_KEY_PREFIX}:${userId}`;
}

/** True when the floating assistant was left open: the panel stays open across pages and reloads until the user closes it or signs out. */
export function loadPanelOpen(userId: string, storage?: StorageLike | null): boolean {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return false;
  try {
    return store.getItem(panelStorageKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function savePanelOpen(userId: string, open: boolean, storage?: StorageLike | null): boolean {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return false;
  try {
    if (open) store.setItem(panelStorageKey(userId), "1");
    else store.removeItem(panelStorageKey(userId));
    return true;
  } catch {
    return false;
  }
}

export function nextMessageId(messages: readonly ChatMessage[]): number {
  return messages.reduce((max, message) => Math.max(max, message.id), 0) + 1;
}

function browserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAnswer(value: unknown): value is AssistantAnswer {
  return isRecord(value)
    && typeof value.answer === "string"
    && Array.isArray(value.nextSteps)
    && Array.isArray(value.blockers)
    && Array.isArray(value.sourcesUsed)
    && Array.isArray(value.observations)
    && typeof value.modelName === "string"
    && typeof value.notice === "string";
}

function sanitizeMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "number" || !Number.isFinite(value.id)) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  if (typeof value.text !== "string") return null;
  const message: ChatMessage = { id: Math.trunc(value.id), role: value.role, text: value.text };
  if (validAnswer(value.answer)) message.answer = value.answer;
  if (value.failed === true) message.failed = true;
  if (typeof value.retryOf === "string") message.retryOf = value.retryOf;
  return message;
}

function trimMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const recent = messages.slice(-MAX_STORED_MESSAGES);
  const kept: ChatMessage[] = [];
  let total = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const message = recent[i]!;
    const size = JSON.stringify(message).length + 1;
    if (kept.length > 0 && total + size > MAX_STORED_CHARS) break;
    kept.push(message);
    total += size;
  }
  return kept.reverse();
}

export function restoreMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  if (messages.length === 0) return [];
  const last = messages[messages.length - 1]!;
  if (last.role !== "user") return [...messages];
  return [
    ...messages,
    {
      id: nextMessageId(messages),
      role: "assistant",
      text: "The answer was interrupted before it finished. Press Try again to ask again.",
      failed: true,
      retryOf: last.text,
    },
  ];
}

export function loadChat(userId: string, scope: ChatScope, storage?: StorageLike | null): ChatMessage[] {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return [];
  try {
    const raw = store.getItem(chatStorageKey(userId, scope));
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== STORAGE_VERSION || !Array.isArray(parsed.messages)) return [];
    const messages: ChatMessage[] = [];
    for (const item of parsed.messages) {
      const message = sanitizeMessage(item);
      if (message !== null) messages.push(message);
    }
    return restoreMessages(trimMessages(messages));
  } catch {
    return [];
  }
}

export function saveChat(userId: string, scope: ChatScope, messages: readonly ChatMessage[], storage?: StorageLike | null): boolean {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return false;
  try {
    const key = chatStorageKey(userId, scope);
    const trimmed = trimMessages(messages);
    if (trimmed.length === 0) {
      store.removeItem(key);
      return true;
    }
    store.setItem(key, JSON.stringify({ v: STORAGE_VERSION, messages: trimmed }));
    return true;
  } catch {
    return false;
  }
}

export function clearChat(userId: string, scope: ChatScope, storage?: StorageLike | null): void {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return;
  const key = chatStorageKey(userId, scope);
  try {
    store.removeItem(key);
  } catch {
    return;
  }
  chatSnapshots.delete(key);
  notifyChat(key);
}

export function clearAllChats(storage?: StorageLike | null): number {
  const store = storage === undefined ? browserStorage() : storage;
  if (store === null) return 0;
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && (key.startsWith(`${ASSISTANT_CHAT_KEY_PREFIX}:`) || key.startsWith(`${ASSISTANT_PANEL_KEY_PREFIX}:`))) keys.push(key);
    }
    for (const key of keys) {
      store.removeItem(key);
      chatSnapshots.delete(key);
      removed += 1;
      notifyChat(key);
    }
  } catch {
    return removed;
  }
  return removed;
}

function notifyChat(key: string): void {
  const listeners = chatListeners.get(key);
  if (!listeners) return;
  for (const listener of Array.from(listeners)) listener();
}

export function chatSnapshot(userId: string, scope: ChatScope): ChatMessage[] {
  const key = chatStorageKey(userId, scope);
  const cached = chatSnapshots.get(key);
  if (cached !== undefined) return cached;
  const restored = loadChat(userId, scope);
  chatSnapshots.set(key, restored);
  return restored;
}

export function subscribeChat(userId: string, scope: ChatScope, listener: () => void): () => void {
  const key = chatStorageKey(userId, scope);
  let listeners = chatListeners.get(key);
  if (!listeners) {
    listeners = new Set();
    chatListeners.set(key, listeners);
  }
  const set = listeners;
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) chatListeners.delete(key);
  };
}

export function updateChat(userId: string, scope: ChatScope, update: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[])): void {
  const key = chatStorageKey(userId, scope);
  const current = chatSnapshot(userId, scope);
  const next = typeof update === "function" ? update(current) : update;
  chatSnapshots.set(key, next);
  saveChat(userId, scope, next);
  notifyChat(key);
}
