import { safePart } from './office-file-rule.js';

// Only a relative draft pattern explicitly quoted in the user's request can
// become a choice. Never enumerate provider folders or use a generated path.
export function requestedFolders(goal: string) {
  const values = new Map<string, string>();
  for (const match of goal.matchAll(
    /(?:\b(?:Zielordner|Ordner|folder)|目录|文件夹)\s*[:：]?\s*(?:"([^"\n]*)"|„([^“\n]*)“|“([^”\n]*)”)/giu,
  )) {
    const name = match[1] ?? match[2] ?? match[3];
    if (
      !name ||
      name.length > 140 ||
      !name
        .split('/')
        .every((part) =>
          safePart(
            part
              .replaceAll('{id}', '1')
              .replaceAll('{kunde}', 'K')
              .replaceAll('{datum}', 'D'),
          ),
        )
    )
      return [];
    const key = name.normalize('NFKC').toLowerCase();
    if (values.has(key) && values.get(key) !== name) return [];
    values.set(key, name);
    if (values.size > 5) return [];
  }
  return [...values.values()];
}
