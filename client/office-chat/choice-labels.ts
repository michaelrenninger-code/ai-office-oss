import type { Chat } from './transport.js';
import type { ChatText } from '../locales/office-chat.js';

// A human label is never a routing key. Numbers only distinguish otherwise
// identical visible names, and stay stable when the list is filtered.
export function choiceLabels(chats: Chat[], t: ChatText) {
  const labels = new Map<string, string>();
  const groups = new Map<string, Chat[]>();
  for (const chat of chats) {
    const key = JSON.stringify([chat.name, chat.profile, chat.projectName]);
    const entries = groups.get(key) ?? [];
    entries.push(chat);
    groups.set(key, entries);
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id));
    for (const [index, chat] of sorted.entries()) {
      const context = [chat.profile, chat.projectName]
        .filter(Boolean)
        .join(' · ');
      labels.set(
        chat.id,
        group.length === 1
          ? context
          : [
              t(chat.kind === 'general' ? 'home' : 'specialistLabel') +
                ' ' +
                (index + 1),
              context,
            ]
              .filter(Boolean)
              .join(' · '),
      );
    }
  }
  return labels;
}
