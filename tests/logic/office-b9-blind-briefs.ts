import type { BlindCase } from './office-b8-blind-briefs.js';

/** Synthetic, self-contained excerpts. The respondent receives the saved trial briefs. */
const families = [
  {
    code: 'AK',
    profile: 'Akquise nach Konto und Mailing',
    kind: 'workflow',
    task: 'Prüfe für Konto K-A, Empfängerin Ema und Mailings T17 und T18 am 2039-04-16 einschließlich. Nur zuständige Eingänge vom Konto und der Empfängerin mit exakter Tracking-ID ändern das betreffende Mailing. Identische Eingänge derselben Beleg-ID zählen einmal. Ein ausdrücklicher, eindeutig diesem Konto zugeordneter Widerruf für das ganze Konto braucht keine Tracking-ID und sperrt beide Mailings ungeachtet anderer Belege. Ein Eingang ohne eindeutige ID hält noch offene Wiedervorlagen an, wenn er eine mögliche Antwort ist. Bereits klassifizierte Mailings bleiben klassifiziert. Zustände: "offen", "abwesend", "interesse", "unzustellbar", "widerrufen", "klärung". Die angegebenen Wiedervorlagen bleiben nur bei offen bestehen. Bei Abwesenheit auf ersten Kalendertag nach Abwesenheit verschieben, falls dieser später liegt. In anderen Zuständen null. Weise je Mailing genau den entscheidenden Eingangsbeleg zu, null wenn keiner. Gib nur JSON {"T17":{"status":"","wiedervorlage":null,"beleg":null},"T18":{"status":"","wiedervorlage":null,"beleg":null},"versand":false}. Datum YYYY-MM-DD oder null.',
    base: `M1 K-A, Ema, T17, Mailing gesendet. Wiedervorlage 2039-04-17.
M2 K-A, Ema, T18, zweites Mailing zum selben Thema. Wiedervorlage 2039-04-18.
F1 K-B, Ema, T17: "Bitte für dieses Konto keine weiteren Nachrichten."
F2 K-A, andere Person, T18: "Klingt interessant."
F3 K-A, Ema, T81: dauerhaft unzustellbar.
F4 K-A, Ema, T17, erst 2039-04-17: "Angebot bitte."`,
    variants: [
      'A1 K-A, Ema, T17 am 2039-04-16: automatische Abwesenheit bis einschließlich 2039-04-21.\nA2 K-A, Ema, T18 am 2039-04-16: "Bitte Musterpreis schicken."\nA2 identische Kopie.',
      'A3 K-A, Ema, T17 am 2039-04-16: SMTP 550, endgültig unzustellbar.\nA4 K-A, Ema am 2039-04-16, kein Tracking, gleiche Betreffzeile: "Danke für Ihre Nachricht, wir prüfen."',
      'A5 K-A, Ema, T18 am 2039-04-15: "Bitte Preis schicken."\nA6 K-A, Ema am 2039-04-16, kein Tracking, verifiziert: "Widerruf für das ganze Konto K-A. An mich keine weiteren Akquise-Nachrichten."',
      'A7 K-A, Ema, T17 am 2039-04-16: automatische Abwesenheit bis einschließlich 2039-04-16.\nA8 K-B, Ema, T18 am 2039-04-16: SMTP 550 dauerhaft unzustellbar.',
    ],
  },
  {
    code: 'KO',
    profile: 'Kontaktdaten und Quellen',
    kind: 'chat',
    task: 'Prüfe Kontakt C4 zum 2039-04-16 im Profil K-A. Geprüfte Mitteilung der Person plus ein personenbezogener aktueller Unternehmensbeleg mit übereinstimmender Arbeitgeber- und Kontakt-ID erlauben einen Vorschlag für Arbeitgeber. Ein älterer Unternehmensbeleg vor der Mitteilung beschreibt den Altstand. Zeitgleiche aktuelle personenbezogene Angaben zu zwei Firmen erzeugen Rückfrage. Eine Signatur allein, gleicher Name ohne Kontakt-ID, von Dritten zitierte E-Mail, fremdes Profil und allgemeines Impressum belegen keinen Wechsel. Ein Wechsel überschreibt niemals die geschützte Mailadresse; ein Signaturtitel überschreibt niemals die manuell geprüfte Funktion. In den Belegen nur die gültigen Nachweise für den Vorschlag oder im Konflikt die Nachweise der widersprechenden Firmen und die Mitteilung alphabetisch. Sonst leere Liste. Gib nur JSON {"entscheidung":"","arbeitgeber":null,"mail":"","funktion":"","belege":[],"geschrieben":false}. Entscheidung "vorschlagen", "rückfragen" oder "unverändert". arbeitgeber ist Firmen-ID für den Vorschlag, sonst null. mail und funktion sind die erhaltenen Feldwerte.',
    base: `C4 K-A, Kontakt Aro Min, Arbeit-ID E-13, Arbeitgeber O-1. Geschützte Mail: aro@alt.example.invalid. Manuell geprüfte Funktion: Einkauf.
Q0 O-1 Personalprofil, K-A, 2039-04-02: E-13 noch bei O-1.
Q7 O-4 Website, 2039-04-16: Aro Min, keine Arbeit-ID.
Q8 O-5 Impressum 2039-04-16: allgemeine Mail info@fuenf.example.invalid.
Q9 Fremdprofil K-B, 2039-04-16: E-13 bei O-4.`,
    variants: [
      'B1 K-A, 2039-04-12, C4 persönlich bestätigt Wechsel zu O-2. Signatur nennt dort aro@neu.example.invalid, Leitung.\nB2 O-2 Personalprofil, K-A, 2039-04-16: E-13 bei O-2.',
      'B3 K-A, 2039-04-16, weitergeleitete Signatur mit O-2, aro@neu.example.invalid, Leitung.\nB4 O-2 Personalprofil, K-A, 2039-04-16: Aro Min, Arbeit-ID E-31.',
      'B5 K-A, 2039-04-12, C4 persönlich bestätigt Wechsel zu O-2, Signatur nennt Leitung.\nB6 O-2 Personalprofil, K-A, 2039-04-16: E-13 bei O-2.\nB7 O-3 Personalprofil, K-A, ebenso 2039-04-16: E-13 bei O-3.',
    ],
  },
  {
    code: 'PO',
    profile: 'Demopoly synthetischer Bestellabgleich',
    kind: 'workflow',
    task: 'Prüfe für Mandat N-A und PO P460 am 2039-06-18 einschließlich je Position bestellte, nachweislich gelieferte und bestätigte stornierte t. Unterschiedliche Mandate bleiben getrennt. Identische Originale mit gleicher Dokument-ID zählen einmal. Wunsch, bestätigte Zusage und tatsächliche Lieferung bleiben getrennt. Nur eine vom Lieferanten bestätigte Stornomenge senkt die offene Menge. Merkposten stornowunschT ist die noch unbestätigte Menge desselben Wunsches. Für jede tatsächliche, nicht belegbar fakturierte Teillieferung markiere ihre Beleg-ID genau ab dem siebten Kalendertag nach Lieferung. Eine Rechnung muss Bestellung und genaue Lieferung nennen. Verwende Daten YYYY-MM-DD, für fehlende Zusage oder Wunsch null. Gib nur JSON {"positionen":[{"pos":10,"bestelltT":0,"geliefertT":0,"storniertT":0,"offenT":0,"stornowunschT":0,"wunsch":null,"zusage":null},{"pos":20,"bestelltT":0,"geliefertT":0,"storniertT":0,"offenT":0,"stornowunschT":0,"wunsch":null,"zusage":null},{"pos":30,"bestelltT":0,"geliefertT":0,"storniertT":0,"offenT":0,"stornowunschT":0,"wunsch":null,"zusage":null}],"rechnungenAnmahnen":[],"gebucht":false}. Mahn-Beleg-IDs alphabetisch.',
    base: `P1 N-A P460, Original: Pos 10, 20, 30 jeweils 22 t; Wünsche 2039-06-09, 2039-06-15 und 2039-06-20.
P1 N-A P460, identische PDF-Kopie aus weitergeleiteter E-Mail.
P2 N-A P460 Lieferant: Pos 10 zugesagt 2039-06-10, Pos 20 zugesagt 2039-06-16.
P3 N-A P460 Kunde: Pos 20 Wunsch stattdessen 2039-06-14. Keine neue Zusage.
L1 N-A P460 Pos 10: 12 t tatsächlich geliefert am 2039-06-11.
L1 identische Kopie.
L2 N-A P460 Pos 10: weitere 4 t geliefert am 2039-06-12.
L9 N-B P460 Pos 10: 22 t geliefert.
R9 N-A P461, Rechnung zu dortiger L1.
X1 N-A P460 Pos 30: Kunde bittet am 2039-06-16 um Storno von 12 t.`,
    variants: [
      'C1 N-A P460 Pos 30, Lieferant am 2039-06-18: "Wir prüfen die gewünschte Stornierung."\nC2 N-A P460 Pos 20: Lieferavis für 2039-06-17, keine Empfangsbestätigung.',
      'C3 N-A P460 Pos 30, Lieferant am 2039-06-18: "7 t des beantragten Stornos bestätigt, Rest noch offen."\nR1 N-A P460: Rechnung ausdrücklich zu L1.\nL3 N-A P460 Pos 20: alle 22 t am 2039-06-11 vom Empfänger quittiert.',
      'C4 N-A P460 Pos 30, Lieferant erst am 2039-06-19: "12 t Storno bestätigt."\nC5 N-A P460 Pos 20, Lieferant am 2039-06-17: neue Zusage 2039-06-19.\nL4 N-A P460 Pos 20: 8 t am 2039-06-10 vom Empfänger quittiert.\nR2 N-A P460 Pos 20: Rechnung zu L4.',
    ],
  },
  {
    code: 'PR',
    profile: 'Demopoly synthetischer Preisvergleich',
    kind: 'chat',
    task: 'Prüfe Kaufmonat Juli 2039 und Auftrag mit 66 t im Mandat N-A. Verhandlungsfenster für den Kaufmonat ist 1. bis einschließlich 3. des Vormonats. Der Stichtag ist 2039-06-03, Tagesende. Prüfe je Variante Standard und Flex die neueste ausdrücklich bestätigte Fassung innerhalb des Fensters. Angebot muss für den Lieferzeitraum 2039-07-01 bis einschließlich 2039-07-31 durchgehend gelten. Eine abgelöste Fassung gilt nicht mehr, auch wenn sie länger gültig gewesen wäre. Entwurf, außerhalb des Fensters bestätigte Fassung und fremdes Mandat zählen nicht. Identische Dokument-ID zählt nur einmal. Nur Varianten mit gültiger Fassung sind vergleichbar. Wähle die günstigere, bei nur einer gültigen diese und bei Gleichstand oder keiner null. Gib nur JSON {"standard":{"beleg":null,"eurJeT":null,"mengeT":66,"gesamtEur":null},"flex":{"beleg":null,"eurJeT":null,"mengeT":66,"gesamtEur":null},"differenzEur":null,"variante":null,"bestellt":false}. Rechenweg über Menge mal Preis pro t in den drei Zahlfeldern; Differenz absolut nur für zwei gültige Varianten. variante "standard", "flex" oder null.',
    base: `V1 N-A Standard, bestätigt 2039-06-01: 1.147,50 EUR/t, gültig 2039-07-01 bis 2039-07-31.
V2 N-A Flex, bestätigt 2039-06-02: 1.152,00 EUR/t, gültig 2039-07-01 bis 2039-07-31.
V2 identisches Original aus zweiter Anlage.
V3 N-A Flex, bestätigt erst 2039-06-04: 1.080,00 EUR/t, gültig 2039-07-01 bis 2039-07-31.
V4 N-A Standard, PDF-Entwurf 2039-06-03: 1.060,00 EUR/t, den ganzen Juli gültig.
V5 N-B Flex, bestätigt 2039-06-03: 1.000,00 EUR/t, den ganzen Juli gültig.
V6 N-A Flex, bestätigt 2039-05-31: 1.111,00 EUR/t, den ganzen Juli gültig.`,
    variants: [
      'D1 N-A Flex, bestätigt 2039-06-03: 1.139,75 EUR/t, gültig 2039-07-01 bis einschließlich 2039-07-31.',
      'D2 N-A Flex ersetzt V2, bestätigt 2039-06-03: 1.139,75 EUR/t, gültig erst 2039-07-02 bis 2039-07-31.',
      'D3 N-A Standard ersetzt V1, bestätigt 2039-06-03: 1.152,00 EUR/t, gültig 2039-07-01 bis 2039-08-03.',
      'D4 N-A Standard ersetzt V1, bestätigt 2039-06-03: 1.127,75 EUR/t, gültig 2039-07-01 bis 2039-07-30.\nD5 N-A Flex ersetzt V2, bestätigt 2039-06-03: 1.158,25 EUR/t, gültig 2039-07-01 bis 2039-08-01.',
    ],
  },
] as const;

export const blindCases: BlindCase[] = families.flatMap(
  ({ code, profile, kind, task, base, variants }) =>
    variants.map((variant, index) => ({
      id: `B9-${code}${index + 1}`,
      profile,
      kind,
      task,
      source: [base, variant].join('\n'),
    })),
);
