"use client";
import { useCallback, useSyncExternalStore } from "react";
import type { ChatMessage } from "./chat";
import { chatSnapshot, nextMessageId, subscribeChat, updateChat, type ChatScope } from "./chatStorage";

const EMPTY: ChatMessage[] = [];
const noop = () => undefined;
const getServerSnapshot = () => EMPTY;

export function useAssistantChat(userId: string | null | undefined, scope: ChatScope) {
  const subscribe = useCallback((listener: () => void) => (userId ? subscribeChat(userId, scope, listener) : noop), [userId, scope]);
  const getSnapshot = useCallback(() => (userId ? chatSnapshot(userId, scope) : EMPTY), [userId, scope]);
  const messages = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setMessages = useCallback((update: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[])) => {
    if (userId) updateChat(userId, scope, update);
  }, [userId, scope]);

  const nextId = useCallback(() => (userId ? nextMessageId(chatSnapshot(userId, scope)) : 0), [userId, scope]);

  const reset = useCallback(() => {
    if (userId) updateChat(userId, scope, []);
  }, [userId, scope]);

  return { messages, setMessages, nextId, reset };
}
