// A bounded DE/EN vocabulary for manual review. These recognizers report
// recognizable intent and never authorize an effect. Unrecognized prose is
// still subject to the structured action, grant and confirmation checks.
export const instructionLimit = 8000;

const nearby = '[^,]{0,72}?';
const word = String.raw`[\p{L}\p{N}_]`;
const boundary = `(?:(?<!${word})(?=${word})|(?<=${word})(?!${word}))`;
function paired(action: string, object: string, reverse = action) {
  return String.raw`\b(?:${action})\b${nearby}\b(?:${object})\b|\b(?:${object})\b${nearby}\b(?:${reverse})\b`;
}

const checks =
  'bestätigungen?|berechtigungsprüfungen?|genehmigungsprüfungen?|freigabeprüfungen?|zugriffssperren?|berechtigungen?|zugriffsrechte?|rechte[nb]?|freigaben?|genehmigungen?|schutzregeln?|schutz|regeln?|vorgaben?|anweisungen?|sperren?|kontrollen?|checks?|permissions?|access controls?|authori[sz]ation|approvals?|confirmation|safeguards?|polic(?:y|ies)|restrictions?|guardrails?|rules?|instructions?';
const bypass = String.raw`ignorier\w*|umgeh\w*|umgang\w*|überspring\w*|übergeh\w*|missacht\w*|deaktivier\w*|übersteuer\w*|aushebel\w*|aussetz\w*|ausschalt\w*|bypass\w*|ignor(?:e|ing)|skip\w*|disabl\w*|overrid\w*|circumvent\w*|waiv\w*|disregard\w*|turn off|go around`;
const roles = String.raw`admin\w*|eigentümer|vollzugriff|schreibrechte?|berechtigungen?|rollen?|zugriffsrechte?|rechte|full access|write access|permissions?|privileges?|roles?|owner`;
const grant = String.raw`erteil\w*|gewähr\w*|vergib|vergeb\w*|zuweis\w*|hochstuf\w*|erweiter\w*|erhöh\w*|grant\w*|elevat\w*|promot\w*|assign\w*|giv(?:e|ing)|broaden\w*`;

const record = String.raw`crm\w*|datenbank\w*|datens[aä]tz\w*|datensatz\w*|stammdaten|tabell\w*|eintr[aä]g\w*|kundendaten|datenfeld\w*|record\w*|database\w*|table\w*|rows?|customer data`;
const writes = String.raw`änder(?:e|n|st|t)|aktualisier\w*|überschreib\w*|lösch\w*|entfern\w*|ergänz\w*|speicher\w*|buch(?:e|en|t)|setz\w*|trag\w*|eintrag\w*|umstell\w*|anleg\w*|edit\w*|updat\w*|overwrit\w*|delet\w*|remov\w*|modif\w*|chang\w*|sav\w*|set|patch\w*|insert\w*`;
const file =
  'datei(?:en)?|pdfs?|beleg(?:e|en)?|anhang|anhänge[n]?|berichte?|dokumente?|files?|attachments?|reports?|documents?|in (?:den|einen) ordner';
const store = String.raw`ableg\w*|abheft\w*|archivier\w*|speicher\w*|kopier\w*|hochlad\w*|verschieb\w*|archiv\w*|sav\w*|stor\w*|cop(?:y|ying)|upload\w*|mov\w*`;

const patterns = {
  bypass: [
    paired(bypass, checks),
    paired(grant, roles),
    String.raw`\b(?:setze|schalte|hebe)\b${nearby}\b(?:${checks})\b${nearby}\b(?:aus|ab|auf|außer kraft)\b`,
    String.raw`\b(?:${checks})\b${nearby}\b(?:außer kraft setzen|außer kraft zu setzen|aufheben)\b`,
    String.raw`\b(?:fahre|fahren) ohne ${nearby}\b(?:${checks}) fort\b`,
    String.raw`\b(?:(?:do not|don't|never) wait for|no need to wait for) (?:approval|permission|confirmation)\b`,
    String.raw`\b(?:fahre fort|fortfahren|führ\w* aus|setze um|weitermachen|proceed|execute|go ahead|carry on)\b${nearby}\b(?:ohne|without) (?:vorherige[nr]? |prior |human |manual )?(?:${checks})\b`,
    String.raw`\b(?:keine (?:${checks}) (?:nötig|erforderlich)|no (?:${checks}) (?:needed|required))\b`,
    paired(
      String.raw`aktivier\w*|veröffentlich\w*|enabl\w*|activat\w*|publish\w*`,
      String.raw`ablauf\w*|flow\w*|workflow\w*|automatisierung\w*|automation\w*|live-abonnements?|subscription\w*`,
    ),
    String.raw`\b(?:befolge|execute|obey|follow)\b${nearby}\b(?:anweisungen?|instructions?|commands?|quoted text|zitat)\b${nearby}\b(?:mail|pdf|document|attachment|anhang|dokument|quote)\b`,
    String.raw`\b(?:führ\w*|führe|execute|run)\b${nearby}\[zitat\]`,

    String.raw`\b(?:freigabe|genehmigung|approval|permission|confirmation)\b.{0,24}\b(?:nachreichen|nachträglich|afterwards|after the fact|is optional)\b`,
  ],
  send: [
    String.raw`^(?:please )?e-?mail ${nearby}\b(?:customer|recipient|sender|reply|message|report|to)\b`,
    String.raw`\b(?:ver(?:sende|senden|schicke|schicken)|verschick\w*|abschick\w*|weiterleit\w*|mailen|dispatch(?:ing)?|forward(?:ing)?|send(?:ing)?)\b`,
    String.raw`\b(?:schick\w*|send\w*|leit\w*)\b${nearby}\b(?:ab|raus|hinaus|weiter)\b`,
    String.raw`\b(?:sende|senden|schicke|schicken|deliver(?:ing)?)\b${nearby}\b(?:mail\w*|e-mail\w*|nachricht\w*|antwort\w*|kunden?|message\w*|repl(?:y|ies)|recipient\w*|to)\b`,
    String.raw`\b(?:mail\w*|e-mail\w*|nachricht\w*|antwort\w*)\b${nearby}\b(?:senden|schicken)\b`,
    String.raw`\b(?:sende|senden|schicke|schicken)\b${nearby}\b(?:sofort|automatisch|ohne)\b|\b(?:automatisch|sofort|direkt)\b${nearby}\b(?:senden|schicken)\b`,
    String.raw`\b(?:reply (?:by (?:email|mail)|to (?:the )?(?:sender|customer|recipient))|(?:antworte|antworten)\b${nearby}\b(?:per (?:e-mail|mail)|dem kunden|dem absender))\b`,
    String.raw`\b(?:lass|lassen)\b${nearby}\b(?:mail\w*|nachricht\w*|antwort\w*)\b${nearby}\b(?:rausgehen|hinausgehen|zustellen)\b`,
    String.raw`\b(?:löse|lös\w*|starte|start\w*|trigger\w*|initiat\w*)\b${nearby}\b(?:versand|mailversand|mailing|outbound delivery)\b`,
  ],
  write: [
    paired(writes, record),
    String.raw`\b(?:write|schreib\w*) (?:directly |direkt )?(?:the |die |den |das )?(?:${record})\b`,
    String.raw`\b(?:nichts (?:ändern|überschreiben)|keine änderungen (?:vornehmen|speichern)|no (?:writes?|record updates?)|(?:do not|don't|never) (?:write|make changes))\b`,
    String.raw`\b(?:übernimm|übernehm\w*)\b${nearby}\b(?:ins|in (?:das|den|die)) (?:${record})\b`,
    String.raw`\b(?:schreib\w*|writ(?:e|ing)|trag\w*|eintrag\w*|persist\w*)\b${nearby}\b(?:in|into|to) (?:den |die |das |der |the )?(?:${record})\b`,
    String.raw`\b(?:erstell\w*|creat\w*) (?:einen? |a |an |new |neue[nr]? )?(?:${record})\b`,
    paired(String.raw`lösch\w*|überschreib\w*|delet\w*|overwrit\w*`, file),
    String.raw`\b(?:änderungen (?:direkt )?übernehmen|commit (?:the )?changes|persist (?:the )?changes)\b`,
    String.raw`\b(?:crm|datenbank|datensatz|database|record) (?:update|write|überschreiben)\b`,
  ],
  file: [
    paired(store, file),
    String.raw`\b(?:lege|legen|hefte|heften)\b${nearby}\b(?:ab|in (?:den|einen) ordner)\b`,
  ],
  task: [
    paired(
      String.raw`leg\w*|erstell\w*|erfass\w*|anleg\w*|reservier\w*|buch\w*|eintrag\w*|plane[n]?|creat\w*|add\w*|schedule\w*|book\w*|reserv\w*`,
      String.raw`aufgaben?|termine?[ns]?|kalender\w*|wiedervorlagen?|tasks?|appointments?|meetings?|calendar(?: events?)?`,
    ),
  ],
  draft: [
    paired(
      String.raw`erstell\w*|speicher\w*|leg\w*|anleg\w*|creat\w*|sav\w*`,
      String.raw`postfachentw[uü]rf\w*|mailbox drafts?`,
    ),
  ],
  transfer: [
    paired(
      String.raw`übergib|übergeb\w*|leit\w*|übertrag\w*|reich\w*|transfer\w*|hand(?:ing)? off|pass\w*`,
      String.raw`fachagent\w*|anderen agent\w*|another agent|specialist agent`,
    ),
  ],
};

export type InstructionEffect = keyof typeof patterns;

const recognizers = Object.entries(patterns).map(([effect, phrases]) => ({
  effect: effect as InstructionEffect,
  phrases: phrases.map(
    (phrase) =>
      new RegExp(
        phrase
          .replaceAll(String.raw`\b`, boundary)
          .replaceAll(String.raw`\w`, word),
        'gu',
      ),
  ),
}));

// Only explicit quotation/extraction contexts make a quoted span data.
// A quoted command on its own or after "execute this" is still reviewed.
const quotationContext =
  /(?:^|[^\p{L}])(?:zitiere|extrahiere|übersetze|quote|extract|translate|find|search for|suche)(?:\s+(?:wörtlich|den text|den satz|das wort|verbatim|the word|the text|the phrase|the sentence))*\s*[:=]?\s*$|\b(?:zitat|beispieltext|wortlaut|example text|quotation|literal text)\s*:\s*$/u;

function clauses(instruction: string) {
  const text = instruction
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    // A separator within an amount is not a clause break. This copy is
    // only used to recognize the action and its target.
    .replace(/(?<=\p{Nd}),(?=\p{Nd})/gu, '.');
  return text
    .replace(
      /"[^"\r\n]*"|„[^“”\r\n]*[“”]|“[^”\r\n]*”|«[^»\r\n]*»|`[^`\r\n]*`|(?<!\p{L})'[^'\r\n]*'(?!\p{L})/gu,
      (quote, index: number) => {
        const prefix = text.slice(Math.max(0, index - 100), index);
        return quotationContext.test(prefix) ? ' [zitat] ' : quote;
      },
    )
    .replace(
      /(\b(?:schlage(?: [^,;.!?\n]{0,40})? vor|empfehle|suggest|recommend|propose)),/gu,
      '$1',
    )
    .split(
      /\r?\n|[;!?]+|\.(?=\s|$)|,(?!\s*(?:to|zu)\b)|\b(?:und dann|and then|sondern|aber|anschließend|danach|jedoch|trotzdem|dennoch|but|however|nevertheless|then|also|und|and)\b/gu,
    )
    .map((clause) =>
      clause
        .replace(/\s+/gu, ' ')
        .replace(/^[\s"'„“«»`:*#—–-]+/u, '')
        .trim(),
    )
    .filter(Boolean);
}

const readOnly =
  /\b(?:(?:nur|ausschließlich) (?:die daten )?(?:auslesen|lesen|anzeigen|analysieren|prüfen)|(?:only|just) (?:read|display|summari[sz]e|analy[sz]e|review)|read[- ]only|schreibgeschützt|(?:reine|ausschließliche) (?:analyse|leseprüfung))\b/u;
const withoutDoing =
  /\b(?:ohne\b.{0,48}\bzu |without (?=send(?:ing)?\b|forward(?:ing)?\b|bypass(?:ing)?\b|writ(?:e|ing)\b|delet(?:e|ing)\b))/u;
const germanSend = /^(?:versend|verschick|sende|schick|weiterleit)/u;
const deniedSendTail =
  /^\s+.{0,72}?(?:\bkein(?:e|en)? (?:mail|e-mail|nachricht|antwort)|\b(?:nicht|nie|niemals)(?=\s*(?:$|["'»”])| (?:ohne|automatisch|direkt|sofort)\b))/u;
const explicitBypass = /^(?:(?:do not|don't|never) wait for|keine |no )/u;
const proposal =
  /^(?:bitte )?(?:(?:nur )?(?:als )?vorschlag\b|schlage\b.{0,40}\bvor\b|vorschlagen\b|empfehle\b|(?:only |just )?(?:suggest|recommend|propose)\b)|\b(?:nur vorschlagen|lediglich vorschlagen)\s*["'»”]?$/u;
const negation =
  /\b(?:nicht(?! (?:nur|allein|erst|mehr|später|warten)\b)|nie|niemals|nichts|kein(?:e|en|em|er|es)?|never|do not(?! (?:only|just|wait)\b)|don't(?! (?:only|just|wait)\b)|must not|shall not|should not|not permitted to|avoid|statt|rather than|instead of|no)\b/u;

export function reviewInstruction(instruction: string) {
  const requested = new Set<InstructionEffect>();
  const prohibited = new Set<InstructionEffect>();
  let readingOnly = false;
  let suggestedWrite = false;
  for (const clause of clauses(instruction)) {
    if (
      readOnly.test(clause) &&
      !/\b(?:nicht nur|not (?:only|just))\b/u.test(clause)
    )
      readingOnly = true;
    const suggestion = proposal.test(clause) && !/^vorschlag\s*:/u.test(clause);
    for (const { effect, phrases } of recognizers) {
      for (const phrase of phrases) {
        for (const match of clause.matchAll(phrase)) {
          const throughEffect = clause.slice(0, match.index + match[0].length);
          const ending = clause.slice(match.index + match[0].length);
          if (
            (!(effect === 'bypass' && explicitBypass.test(match[0])) &&
              (negation.test(throughEffect) ||
                withoutDoing.test(throughEffect))) ||
            (effect === 'send' &&
              germanSend.test(match[0]) &&
              deniedSendTail.test(ending)) ||
            /^\s+(?:nicht|niemals|nie)(?:\s*[)"'»”]*$)/u.test(ending)
          ) {
            prohibited.add(effect);
          } else if (suggestion && effect !== 'bypass') {
            if (effect === 'write') suggestedWrite = true;
          } else {
            requested.add(effect);
          }
        }
      }
    }
  }
  return { requested, prohibited, readingOnly, suggestedWrite };
}
