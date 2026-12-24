import { createLinkKeeper } from "@/modules/messaging/chat-view-model";

const keepLinks = createLinkKeeper();

/** Every load of a conversation goes through here, so its photos keep their address and are not downloaded again. */
export async function loadChat<T extends { messages: any[] } | null>(load: () => Promise<T>): Promise<T> {
  const chat = await load();
  return chat ? { ...chat, messages: keepLinks(chat.messages) } : chat;
}

// What was typed in each chat and not sent yet.
const drafts = new Map<string, string>();
export const readDraft = (chatId: string) => drafts.get(chatId) ?? "";
export function saveDraft(chatId: string, text: string) {
  if (text.trim()) drafts.set(chatId, text);
  else drafts.delete(chatId);
}
