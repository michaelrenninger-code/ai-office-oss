// Interpret one explicit assignment. No inferred IDs, hidden defaults or writes.
export function settingRequest(line: string) {
  const input = line.trim();
  const match =
    /^(?:bitte\s+)?(?:ändere|setze|stelle)\s+(?:(?:den|die|das)\s+)?(.+?)\s+(?:auf|in)\s+(.+)$/iu.exec(
      input,
    ) ??
    /^(?:please\s+)?(?:set|change)\s+(?:the\s+)?(.+?)\s+to\s+(.+)$/iu.exec(
      input,
    ) ??
    /^([^:=]+)(?:(?<!\d):|=)(.*)$/u.exec(input);
  if (!match) return;
  const key = match[1].trim().replace(/^Namen$/iu, 'Name');
  if (!key) return;
  return { key, value: match[2].trim() };
}
