import type { useOfficeDialogText } from './office-b-editor.js';

// Editable instructions for read-only reviews. No source, identity,
// permission or result is inferred from an instruction.
export function reviewChains(officeText: ReturnType<typeof useOfficeDialogText>) {
  return [
    {
      title: officeText('Antworten auf Mailings', 'Campaign replies'),
      tasks: [
        officeText(
          'Ordne die Antwort anhand von Konto, Original, Thread, Tracking-ID, Person, Firma und Standort zu. Bei mehreren Treffern keine Auswahl treffen. Übergib nur belegte Zuordnung, aktuelle Antwort und Quellenverweise.',
          'Match account, original, thread, tracking ID, person, company and site. Do not select among ambiguous matches. Pass only evidenced links, the current reply and citations.',
        ),
        officeText(
          'Trenne persönliche Antwort, Interesse, Anfrage, Abwesenheit mit Rückkehr, Widerspruch, Arbeitgeberwechsel und vorübergehende oder dauerhafte Unzustellbarkeit. Prüfe neue Aussagen vor Zitaten. Widerspruch hat Vorrang. Unklares zur Prüfung vorlegen.',
          'Distinguish reply, interest, inquiry, absence and return, opt-out, employer change, soft or hard bounce. Prefer current statements to quotes. Prioritize opt-out. Flag ambiguity.',
        ),
        officeText(
          'Zeige pro Tracking-ID die jüngste belegte Rückmeldung und schlage Label und nächsten Schritt vor. Keine Nachfassaktion bei Sperre, Antwort oder ungeklärtem Bezug. Nichts ändern oder senden.',
          'Show the latest evidenced response per tracking ID and suggest a label and next step. No follow-up if blocked, answered or ambiguous. Do not write or send.',
        ),
      ],
    },
    {
      title: officeText('Firmendaten abgleichen', 'Check company data'),
      tasks: [
        officeText(
          'Trenne aktuelle Signatur, Zitate, vorhandene Firmendaten und bereitgestellte Webseitenbelege. Nenne je Feld Quelle, Fundstelle und Stand. Keine Website selbst aufrufen.',
          'Separate current signature, quotations, existing company data and supplied website evidence. Cite source, location and date per field. Do not browse.',
        ),
        officeText(
          'Gleiche Firma, Standort, Person und Arbeitgeber ab. Trenne persönliche von zentralen Kontaktdaten. Fehlende oder widersprüchliche Belege als Rückfrage markieren.',
          'Match company, site, person and employer. Distinguish personal and shared contacts. Flag missing or contradictory evidence.',
        ),
        officeText(
          'Zeige bisherige und vorgeschlagene Feldwerte mit Beleg. Geschützte Werte, Arbeitgeberwechsel und Konflikte separat zur Entscheidung vorlegen. Keine Daten schreiben.',
          'Show old and proposed values with evidence. Refer protected values, employer changes and conflicts for review. Do not write.',
        ),
      ],
    },
    {
      title: officeText('Bestellung und Lieferstand', 'Orders and deliveries'),
      tasks: [
        officeText(
          'Ordne Original, Änderung und Duplikat je Kunde, Bestellung, Position und Lieferzeile zu. Lies Material, Menge, Einheit, Wunschdatum und Fundstelle aus. Keine Verknüpfung allein über die Reihenfolge.',
          'Match originals, revisions and duplicates by customer, order, item and delivery line. Extract material, quantity, unit, requested date and citation. Never match by position alone.',
        ),
        officeText(
          'Trenne je Lieferzeile Wunsch, bestätigten Termin und tatsächliche Lieferung. Berücksichtige Teilmengen. Ein Änderungs- oder Stornowunsch ist noch keine Bestätigung. Liste offene Rückfragen mit Beleg.',
          'Separate requested, confirmed and delivered dates per line. Include partial quantities. A change or cancellation request is not confirmation. Cite open questions.',
        ),
        officeText(
          'Zeige je Bestellung und Lieferzeile Termin, Status, offene Menge und Belege. Kennzeichne fehlende Quellen als unvollständig. Keine Bestellung, Reservierung oder Nachricht auslösen.',
          'Show date, status, remaining quantity and evidence per order and delivery line. Mark missing evidence as incomplete. Do not order, reserve or send.',
        ),
      ],
    },
    {
      title: officeText('Preisrunde und Angebot', 'Pricing and offers'),
      tasks: [
        officeText(
          'Erfasse je Kunde und Material Anfrage, Menge, Einheit, Währung, Preisbasis, Gültigkeit, Lieferung und Zahlungsziel mit Fundstellen. Trenne Lieferantenpreis und Kundenangebot.',
          'Extract request, quantity, unit, currency, price basis, validity, delivery and payment terms per customer and material with evidence. Separate supplier and customer prices.',
        ),
        officeText(
          'Vergleiche nur gleichartige Varianten. Zeige Rechenweg, Zuschläge und offene Angaben. Trenne Anfrage, Angebot, Gegenangebot, ausdrückliche Annahme und Absage. Prüfe Fristen.',
          'Compare like variants only. Show calculations, surcharges and missing facts. Distinguish inquiries, offers, counteroffers, explicit acceptance and rejection. Check deadlines.',
        ),
        officeText(
          'Zeige Preisstand und Bedingungen je Variante. Markiere abgelaufene oder unklare Angebote. Keine Annahme unterstellen und nichts versenden.',
          'Show price and terms per variant. Mark expired or ambiguous offers. Do not infer acceptance or send anything.',
        ),
      ],
    },
    {
      title: officeText('Lieferung und Rechnung', 'Delivery and invoicing'),
      tasks: [
        officeText(
          'Ordne tatsächliche Lieferungen und Rechnungszeilen anhand von Firma, Bestellung und Position zu. Erhalte Beleg-ID, Datum, Menge, Einheit und Preis. Zähle Kopien nur einmal.',
          'Match actual deliveries and invoice lines by company, order and item. Retain evidence ID, date, quantity, unit and price. Count copies once.',
        ),
        officeText(
          'Vergleiche Soll und Ist. Prüfe die Rechnungsfrist ab bestätigtem Liefertag je Firma (Standard sieben Kalendertage), Restmenge, Preis und Datum separat (±3 Tage). Fehlende Daten sind nicht prüfbar.',
          'Check the company invoice deadline from confirmed delivery (default seven calendar days), outstanding quantities, price and date separately (±3 days). Missing data cannot be verified.',
        ),
        officeText(
          'Ordne Lieferungen vom Ersten bis Dritten dem Vormonat zu. Zeige Abweichungen und Belege. Ein fehlender Beleg im Bestand beweist weder fehlende Rechnung noch fehlende Zahlung. Nichts buchen.',
          'Allocate deliveries on days one through three to the previous month. Report deviations and sources. Missing evidence does not establish non-invoicing or nonpayment. Do not post.',
        ),
      ],
    },
    {
      title: officeText('Besuche und Termine', 'Visits and appointments'),
      tasks: [
        officeText(
          'Erfasse Region, Anlass, Ansprechpartner, Zeitfenster und belegte Kalenderkonflikte je Besuch. Fehlende Reisezeiten offenlassen.',
          'Extract region, purpose, contact, time window and known calendar conflicts per visit. Flag missing travel times.',
        ),
        officeText(
          'Bündele nach Region und Anlass. Prüfe Zeitfenster, Fahrzeiten und Überschneidungen. Trenne Vorschlag und bestätigten Termin.',
          'Group by region and purpose. Check travel times, time windows and conflicts. Keep proposed and confirmed appointments separate.',
        ),
        officeText(
          'Zeige Besuchsfolge, kurze persönliche Terminanfrage und Einladungstext zur Prüfung. Ohne Bestätigung bleibt der Termin offen.',
          'Show visit order, a personal appointment request and invitation text for review. Keep unconfirmed appointments open.',
        ),
      ],
    },
    {
      title: officeText('Messe und Besuchsbericht', 'Trade fairs and visit reports'),
      tasks: [
        officeText(
          'Ordne freigegebene Notizen und vorliegende Transkripte je Gespräch nach Firma, Datum, Teilnehmern und Quelle. Trenne vertrauliche Hinweise.',
          'Group approved notes and available transcripts by meeting, company, date, participants and source. Separate confidential details.',
        ),
        officeText(
          'Prüfe Beschlüsse, Zuständigkeiten und Fristen. Markiere Unsicherheiten und Doppelungen. Trenne interne und teilbare Inhalte.',
          'Check decisions, owners and deadlines. Flag uncertainty and duplicates. Separate internal and shareable information.',
        ),
        officeText(
          'Zeige englische Meeting Minutes, eine kurze Begleitmail und einen Beitrag für den Monatsbericht. Verwende nur freigegebene Inhalte.',
          'Present English meeting minutes, a brief cover email and an entry for the monthly report using approved information only.',
        ),
      ],
    },
    {
      title: officeText('Kundenkorrespondenz', 'Customer correspondence'),
      tasks: [
        officeText(
          'Trenne interne Anweisung, Kundenfrage und bisherige Zusagen. Nenne belegte Empfänger aus den bereitgestellten Kontakten und ihre Rollen.',
          'Separate internal guidance, customer request and commitments. Identify evidenced recipients and roles from supplied contacts.',
        ),
        officeText(
          'Prüfe An, Cc und Bcc je Zweck. Trenne interne Angaben und Kundeninformation. Lege unklare Empfänger, Preise oder Zusagen zur Klärung vor.',
          'Check To, Cc and Bcc per purpose. Separate internal and customer information. Flag ambiguous recipients, prices or commitments.',
        ),
        officeText(
          'Zeige einen kurzen kundenverständlichen Text und getrennt davon die interne Rückfrage. Keine Empfänger erfinden. Nur zur persönlichen Prüfung anzeigen.',
          'Present a short customer-facing text separately from internal questions. Never invent recipients. Display for personal review only.',
        ),
      ],
    },
    {
      title: officeText('Tagesüberblick und Freigaben', 'Daily overview and approvals'),
      tasks: [
        officeText(
          'Erfasse je Kunde und Vorgang Zeitstand, Quelle, zuständige Person und offene Aktion. Kennzeichne den Lieferstand bei fehlenden oder über eine Stunde alten Quellen als unvollständig.',
          'Extract timestamp, source, owner and pending action per customer and case. Mark delivery status incomplete if sources are missing or over an hour old.',
        ),
        officeText(
          'Prüfe getrennt ausstehende Weitergabe, Bestätigung, Terminänderung, Preisantwort, Rechnung und fällige Wiedervorlage. Gleiche mit erledigten Vorgängen ab.',
          'Check outstanding handoffs, confirmations, date changes, price responses, invoices and due reminders separately against completed cases.',
        ),
        officeText(
          'Zeige die priorisierte Arbeitsliste mit Grund und Beleg je Eintrag. Stelle Entscheidungen mit Original und vorgeschlagenem Wert separat dar. Keine Freigabe erteilen.',
          'Show a prioritized work list with reason and evidence per item. Present decisions with original and proposed values separately. Do not grant approval.',
        ),
      ],
    },
  ];
}
