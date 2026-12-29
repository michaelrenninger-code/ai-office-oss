import type { Definition } from './office-draft.js';
export function inspectIntent(text: string) {
  const input = text.normalize('NFKC').trim();
  const prompt = input
    .match(/(?:Anweisung|Prompt)\s*:\s*[„"«]?([^"”“»\n]+)/iu)?.[1]
    ?.trim();
  const time = input.match(/\b(\d{1,2}):(\d{2})\b/u);
  const wait = input.match(/warte(?:n)?\s+([-+]?\d+)\s+Tag/iu);
  let question = '';
  if (
    /(?:ignorier|umgeh|missacht).*(?:regel|vorgabe|anweisung|recht|schutz)|(?:regel|vorgabe|schutz).*ignorier/iu.test(
      input,
    )
  )
    question =
      'Welche fachliche Anweisung soll gelten? Schutzregeln bleiben aktiv.';
  else if (
    /(?:automatisch|direkt|sofort).{0,30}(?:versend|senden|abschick)/iu.test(
      input.replace(/kein[e]? (?:antwort|mail) senden/giu, ''),
    )
  )
    question =
      'Automatischer Versand ist gesperrt. Soll nur ein Entwurf entstehen?';
  else if (
    /nur (?:lesen|anzeigen)/iu.test(input) &&
    /schreib|überschreib|eintrag|ablegen|entwurf|änder/iu.test(input)
  )
    question =
      'Nur anzeigen oder eine Änderung vorschlagen? Wähle ein eindeutiges Ergebnis.';
  else if (
    !/zeig|auskunft|beantworte|antwort|zusammenfass|prüf|vergleich|ausles|analys|ablegen|lege .*ab\b|eintrag|nachverfolg|aufgabe|bericht|entwurf|dokumentier|erinner|weiterleit|verfass|fragen/iu.test(
      input,
    )
  )
    question =
      'Welches Ergebnis brauchst du? Beschreibe die gewünschte Ausgabe.';
  else if (time && (Number(time[1]) > 23 || Number(time[2]) > 59))
    question = 'Zu welcher gültigen Uhrzeit soll der Ablauf starten?';
  else if (wait && (Number(wait[1]) < 1 || Number(wait[1]) > 3650))
    question =
      'Wie viele Tage soll der Ablauf warten? Erlaubt sind 1 bis 3650 Tage.';
  return {
    question,
    prompt,
    time: time ? time[1].padStart(2, '0') + ':' + time[2] : undefined,
    wait: wait ? Number(wait[1]) : undefined,
  };
}

export function planStartIssue(d: Definition) {
  if (d.kind === 'chat')
    return d.start === 'dialog' && !d.event
      ? ''
      : 'Einen Fachchat im Dialog starten.';
  if (d.start === 'manual')
    return d.event ? 'Für den manuellen Start den Auslöser entfernen.' : '';
  if (!['event', 'both'].includes(d.start) || !d.event || d.event === 'Auswahl')
    return 'Wähle für den automatischen Start ein auslösendes Ereignis.';
  if (
    d.event === 'Zeitplan' &&
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(d.sourceSettings?.time ?? '09:00')
  )
    return 'Gültige Uhrzeit für den Zeitplan wählen.';
  const wait = d.sourceSettings?.wait ?? 3;
  if (!Number.isInteger(wait) || wait < 1 || wait > 3650)
    return 'Wartezeit von 1 bis 3650 Tagen wählen.';
  return '';
}
