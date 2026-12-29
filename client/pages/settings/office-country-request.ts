// Only populate the editable picker. Never submit the original instruction.
// If a conjunction could be part of a name, require the picker instead.
export function requestedCountries(
  input: string,
  language: string,
  options: readonly string[],
) {
  if (!input || input.length > 100 || !options.length) return;
  const text = input.trim().normalize('NFC').replace(/\s+/gu, ' ');
  const de = language.startsWith('de'),
    zh = language.startsWith('zh');
  const list = (
    de ? /^nur (.+)$/iu : zh ? /^仅限(.+)$/u : /^(.+) only$/iu
  ).exec(text)?.[1];
  if (!list) return;
  const parts = list.split(
    de ? /,|;| und /iu : zh ? /、|，|,|和/u : /,|;| and /iu,
  );
  if (parts.length >= options.length) return;
  const result: string[] = [];
  try {
    const names = new Intl.DisplayNames([language], {
      type: 'region',
      fallback: 'none',
    });
    const lookup = new Map<string, string | null>();
    for (const code of options) {
      const label = names
        .of(code)
        ?.normalize('NFC')
        .toLocaleLowerCase(language);
      if (label) lookup.set(label, lookup.has(label) ? null : code);
    }
    for (const part of parts) {
      const value = part.trim();
      const code = options.includes(value)
        ? value
        : lookup.get(value.toLocaleLowerCase(language));
      if (!code || result.includes(code)) return;
      result.push(code);
    }
  } catch {
    return;
  }
  return result;
}
