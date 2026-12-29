import { exampleFlows } from '../../../server/providers/crm/office-example-flows.js';
// Synthetic R14 examples only. Never include a real account or connection.
export const examples = {
  profiles: {
    'Firma Nord': '9245204b-48ec-5b59-aec0-a8e07571ad91',
    'Firma Süd': '2841933e-30de-534d-b480-6b7bfe729232',
    'Privat · Kanzlei': '8b97f782-2b65-547a-8ee4-bc5fea23e745',
    Werkstatt: '7b0d13a1-897f-5909-ad8d-377e237e1f5e',
  },
  preferences: {
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.1.0.000000000001': {
      Name: 'Auftragsprüfung',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: 'a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.1.0.000000000002': {
      Name: 'Korrespondenz',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '7612e373-ad17-4560-8917-7d45d927d41d',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.1.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'OpenAI',
      Verbindung: 'Neu verbinden',
      Freigabe: 'Nur ich',
      Modelle: 'Kompakt',
      Aufgaben: 'Dokumente, Chat',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.2.0': {
      Konto: 'Musterkonto',
      'Verbundene Dienste': 'Mail, Drive, Sheets, Docs, Kalender',
      Ablage: 'Originale/{id}',
      'Name je Version': '{id}_{version}',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.2.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'Google',
      Kontoname: 'Vertrieb',
      Adresse: 'vertrieb@example.com',
      Dienste: 'E-Mail',
      'Ordner, Kalender und Listen': 'Posteingang',
      Berechtigung: 'Lesen',
      Richtung: 'Nur importieren',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.3.0': {
      Anzeigename: 'Musterperson',
      Signatur: 'M. Beispiel',
      Sprache: 'Deutsch',
      Zeitzone: 'Europe/Berlin',
      'Diktat anbieten': 'Nein',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.3.1': {
      'Name des Eintrags': 'Muster',
      Anzeigename: 'MR',
      Sprache: 'Deutsch',
      Datumsformat: '17.12.2026',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.4.0': {
      'Art der Erinnerung': 'Aufgabe',
      Zuständig: 'Ich',
      'Wartezeit in Tagen': '3',
      'Wann endet die Erinnerung?': 'Fachliche Antwort',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.4.1': {
      'Name des Eintrags': 'Muster',
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      'Ruhezeit ab': '20:00',
      'Ruhezeit bis': '07:00',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.5.0': {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil':
        'Mailtext, Anhänge, Tabelle lesen, Tabelle ändern, Wissen, Datei ablegen, Entwurf, Freigeben, Versandprobe, Aufgabe, Weitergabe',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.5.1': {
      'Name des Eintrags': 'Muster',
      Person: 'Mia · Vertrieb',
      Rolle: 'Lesen',
      'Sichtbare Bereiche': 'Vertrieb',
      Vorgänge: 'Lesen',
      Feldrechte: 'Verkaufschancen, Unternehmen, Kontakte, Aufgaben, Beträge',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.7.0': {
      Prüft: 'Ich',
      Freigabe: 'Je Empfänger',
      'Zulässige Aktion': 'Vorschlag, Entwurf',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.7.1': {
      'Name des Eintrags': 'Muster',
      Vorgang: 'Rabattantrag',
      'Schwelle in Prozent': '10',
      'Zulässige Genehmiger': 'Teamleitung',
      'Fehlende Zuständigkeit': 'Blockieren',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.8.0': {
      'Aufbewahrung in Tagen': '90',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.8.1': {
      'Name des Eintrags': 'Muster',
      Anmeldung: 'Bestehende Anmeldung',
      Sitzung: '15 Minuten',
      Aufbewahrung: '7 Tage',
      Umfang: 'Nur Fehler',
    },
    'office.r14.9245204b-48ec-5b59-aec0-a8e07571ad91.sample': {
      profile: 'P-N',
      account: 'MB-1',
      brand: 'DEMOPOLY',
      primary: 'Kunde Nord',
      second: 'Kunde Süd',
      code: 'PO 4711',
      num: 'K-17',
      site: 'Werk Ulm',
      addr: 'einkauf.nord@gruppe.example',
      addrB: 'einkauf.sued@gruppe.example',
      recipient: 'ricardo@partner.example',
      scope: 'Nr. P-N',
      subject: 'Bestellung',
      nameA: 'Einkauf Nord',
      folder: 'Bestellungen',
      pattern:
        '{Kundennummer}_{Bestellnummer}_{Belegdatum}_{Dokumentart}.{Endung}',
      table: '43579311-98de-40b6-a1f8-fe957864cc85',
      field: '8a1a96dd-85fa-4207-9395-ea08f3f51d81',
      validFrom: '2025-01-01',
      validTo: '2028-12-31',
      kind: '0',
      price: '82',
      edition: '1',
    },
    'office.example.c192eb87-930f-5ba6-8658-7af24b4227f9': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Regel","id":"6e5e47de-dbc3-40ef-9f86-97994f57f750","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"5d5f59ee-0cee-4092-8176-3e4aa5ac20c1","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"fe689a72-d5ec-40b0-93e7-26debc5eb5ad","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.030f0262-01c8-5c81-bfe5-36c36968c14d': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"9b1a75c6-4dc9-4e52-a6f9-e5b2c51ebaf2","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"3291df2c-2ef4-4441-89b2-b22347515b28","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Rückfrage","id":"78986519-ff35-4a2b-8b6b-6d1790563e5d","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"55a4bb12-53df-49a1-ac70-2d3abd8919f3","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.f2d3980b-61b8-5cef-ac8e-5e1820048c47': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"ecdec527-c355-4cbd-988c-babb108b103e","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"7f060177-6404-4606-9917-eedc8502af32","agent":"a2b26ed0-5c2e-4db9-a2fc-66cc82a486b0","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.6d45de27-c90b-56e2-a1aa-b842f208a339': {
      original:
        '{"source":"mail","goal":"file","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Ablegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.6ee5f459-d985-5a58-a685-37d1d52e062a': {
      original:
        '{"source":"mail","goal":"mark","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":[],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Markieren"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.61e155ec-81ad-5983-aa4e-8c014008c478': {
      original:
        '{"source":"mail","goal":"record","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Registrieren"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.d7464e6a-cd02-54f4-9574-6f778bed6e00': {
      original:
        '{"source":"mail","goal":"mechanical","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Markieren","Ablegen","Registrieren"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.7978b9d3-9f81-5383-8aed-c631343d915f': {
      original:
        '{"source":"mail","goal":"appointment","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Vertrieb","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":[],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Ablegen"],"destination":"Aufgaben","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Verkaufschancen","Unternehmen","Kontakte","Aufgaben","Beträge"]}',
    },
    'office.example.ea119140-ccde-5890-86d5-eac385899289': {
      original:
        '{"source":"mail","goal":"pdf","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Ablegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"E-Mail","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.a680593d-b42b-5e52-9479-cbff6351a645': {
      original:
        '{"source":"time","goal":"delivery","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Vertrieb","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Aufgaben","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"Zeitplan","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Verkaufschancen","Unternehmen","Kontakte","Aufgaben","Beträge"]}',
    },
    'office.example.c7d1a46f-f04a-5e0a-8749-f5321f0a5c7b': {
      original:
        '{"source":"paste","goal":"opportunity","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Verkaufschancen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"Texteingabe","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.466f2566-ffae-57e9-b029-627214249940': {
      original:
        '{"source":"tables","goal":"native-leads","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Leads","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.0237323d-06bf-5372-9b25-833e8a6b9510': {
      original:
        '{"source":"tables","goal":"native-opportunities","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Verkaufschancen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.c1b93856-7942-57bc-a5f8-83f6d941c73b': {
      original:
        '{"source":"tables","goal":"native-approvals","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Berichte","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Freigaben","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Summen je Währung"]}',
    },
    'office.example.0e93e778-933d-5b65-913b-1ba92dcce0a6': {
      original:
        '{"source":"tables","goal":"native-tasks","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Vertrieb","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Aufgaben","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Verkaufschancen","Unternehmen","Kontakte","Aufgaben","Beträge"]}',
    },
    'office.example.c5452645-43f0-5608-9212-bd33ab08d034': {
      original:
        '{"source":"tables","goal":"native-signals","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Aufgaben","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.c9500feb-e654-5532-b57f-e4f024342c54': {
      original:
        '{"source":"tables","goal":"context-mail","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"E-Mail","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Betreff","Absender","Nachricht"]}',
    },
    'office.example.f4bab7fb-8f54-58e4-9de3-5bd36299a1b1': {
      original:
        '{"source":"tables","goal":"context-sales","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Vertrieb","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Verkaufschancen","Unternehmen","Kontakte","Aufgaben","Beträge"]}',
    },
    'office.example.833eca66-853d-5006-a615-1380dc2c14ba': {
      original:
        '{"source":"tables","goal":"context-orders","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.4aa756d9-8651-5e43-8b89-9bd6556e905b': {
      original:
        '{"source":"tables","goal":"context-analysis","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Berichte","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Summen je Währung"]}',
    },
    'office.example.982e038b-59b9-5101-921b-b3addef77da5': {
      original:
        '{"source":"tables","goal":"context-tasks","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Aufgaben","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Fälligkeit","Status","Zuordnung"]}',
    },
    'office.example.10cf7562-a2d3-50bd-ac27-7f5e65f18083': {
      original:
        '{"source":"tables","goal":"context-approvals","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Freigaben","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Anträge","Zuständigkeit","Status"]}',
    },
    'office.example.fb2df024-302c-5ea5-a9ff-240005bf2137': {
      original:
        '{"source":"tables","goal":"event1","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Vertrieb","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Verkaufschancen","Unternehmen","Kontakte","Aufgaben","Beträge"]}',
    },
    'office.example.6fff16c7-956a-529e-baa1-205981f68e5d': {
      original:
        '{"source":"tables","goal":"event2","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Bestellungen","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Bestellpositionen","Lieferung","Kunde"]}',
    },
    'office.example.6b504ece-b55c-5505-9b8f-201cdbbe9ae7': {
      original:
        '{"source":"tables","goal":"event3","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Berichte","event":"Termin verschoben","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Summen je Währung"]}',
    },
    'office.example.a2dea1ad-ef72-551f-b375-8f223fcc4811': {
      original:
        '{"source":"tables","goal":"event4","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Aufgaben","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"CRM-Ereignis","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Fälligkeit","Status","Zuordnung"]}',
    },
    'office.example.d2844a6e-9f80-54be-bb92-be798e3a3871': {
      original:
        '{"source":"time","goal":"event5","account":"Vertrieb","mailbox":"Posteingang","mailEvent":"Neue E-Mail","context":"Freigaben","event":"Jede Änderung","condition":"Alle sichtbaren","logic":"Alle Filter","senders":["Einkauf","Kunden Nord"],"types":["PDF"],"access":["Nachricht","Anhang","Kundenzuordnung","Ziel schreiben"],"actions":["Aufgabe anlegen"],"destination":"Bestellungen","approval":"Zuständige Person","mapping":{},"model":"Kompakt · OpenAI","prompt":"Prüfe die freigegebenen Angaben sorgfältig.","skills":["Text zusammenfassen"],"startKind":"Zeitplan","time":"08:30","repeat":"Einmalig","questionText":"Was ist aktuell offen?","scope":["Anträge","Zuständigkeit","Status"]}',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.1.0.000000000001': {
      Name: 'Auftragsprüfung',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '94193254-517f-4603-9e69-0e6f347f364e',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.1.0.000000000002': {
      Name: 'Korrespondenz',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: 'bd2e35d6-558d-45a1-86e9-d24861c4f3fd',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.1.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'OpenAI',
      Verbindung: 'Neu verbinden',
      Freigabe: 'Nur ich',
      Modelle: 'Kompakt',
      Aufgaben: 'Dokumente, Chat',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.2.0': {
      Konto: 'Musterkonto',
      'Verbundene Dienste': 'Mail, Drive, Sheets, Docs, Kalender',
      Ablage: 'Originale/{id}',
      'Name je Version': '{id}_{version}',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.2.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'Google',
      Kontoname: 'Vertrieb',
      Adresse: 'vertrieb@example.com',
      Dienste: 'E-Mail',
      'Ordner, Kalender und Listen': 'Posteingang',
      Berechtigung: 'Lesen',
      Richtung: 'Nur importieren',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.3.0': {
      Anzeigename: 'Musterperson',
      Signatur: 'M. Beispiel',
      Sprache: 'Deutsch',
      Zeitzone: 'Europe/Berlin',
      'Diktat anbieten': 'Nein',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.3.1': {
      'Name des Eintrags': 'Muster',
      Anzeigename: 'MR',
      Sprache: 'Deutsch',
      Datumsformat: '17.12.2026',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.4.0': {
      'Art der Erinnerung': 'Aufgabe',
      Zuständig: 'Ich',
      'Wartezeit in Tagen': '3',
      'Wann endet die Erinnerung?': 'Fachliche Antwort',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.4.1': {
      'Name des Eintrags': 'Muster',
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      'Ruhezeit ab': '20:00',
      'Ruhezeit bis': '07:00',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.5.0': {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil':
        'Mailtext, Anhänge, Tabelle lesen, Tabelle ändern, Wissen, Datei ablegen, Entwurf, Freigeben, Versandprobe, Aufgabe, Weitergabe',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.5.1': {
      'Name des Eintrags': 'Muster',
      Person: 'Mia · Vertrieb',
      Rolle: 'Lesen',
      'Sichtbare Bereiche': 'Vertrieb',
      Vorgänge: 'Lesen',
      Feldrechte: 'Verkaufschancen, Unternehmen, Kontakte, Aufgaben, Beträge',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.7.0': {
      Prüft: 'Ich',
      Freigabe: 'Je Empfänger',
      'Zulässige Aktion': 'Vorschlag, Entwurf',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.7.1': {
      'Name des Eintrags': 'Muster',
      Vorgang: 'Rabattantrag',
      'Schwelle in Prozent': '10',
      'Zulässige Genehmiger': 'Teamleitung',
      'Fehlende Zuständigkeit': 'Blockieren',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.8.0': {
      'Aufbewahrung in Tagen': '90',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.8.1': {
      'Name des Eintrags': 'Muster',
      Anmeldung: 'Bestehende Anmeldung',
      Sitzung: '15 Minuten',
      Aufbewahrung: '7 Tage',
      Umfang: 'Nur Fehler',
    },
    'office.r14.2841933e-30de-534d-b480-6b7bfe729232.sample': {
      profile: 'P-S',
      account: 'MB-P-S',
      brand: 'Firma Süd',
      primary: 'Kunde Nord',
      second: 'Kunde Süd',
      code: 'PO 4711',
      num: 'K-17',
      site: 'Werk Ulm',
      addr: 'einkauf.nord@gruppe.example',
      addrB: 'einkauf.sued@gruppe.example',
      recipient: 'ricardo@partner.example',
      scope: 'Nr. P-S',
      subject: 'Bestellung',
      nameA: 'Einkauf Nord',
      folder: 'Ablage P-S',
      pattern:
        '{Kundennummer}_{Bestellnummer}_{Belegdatum}_{Dokumentart}.{Endung}',
      table: '34daa4f3-4223-4612-bd20-7945f1fd9884',
      field: '2760a6e8-502c-4a61-ab79-edea68bff240',
      validFrom: '2025-01-01',
      validTo: '2028-12-31',
      kind: '0',
      price: '97',
      edition: '1',
    },
    'office.example.2697e9bd-aaa1-5be2-8c88-2476c57264fe': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Regel","id":"9aad28a6-4ce0-4302-9cbd-9426e0fbae7e","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"555a1620-47b2-4307-8c19-de8a3fd10e93","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"41e81722-b34e-4b65-9ce6-4d5185b3448f","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.d47a206b-bfde-5f9c-99fc-c6e78a243cc5': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"563f27f1-4ab5-4a9c-b58e-dc3e9f28e238","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"4895fcdc-c3d1-4ddd-a47e-199fcede3c70","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Rückfrage","id":"4d47ea48-d25e-440d-a4da-2aa996881f2e","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"95fb7f59-80b5-4ebe-997f-4d4d510f7f1d","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.02036d9c-fe4c-5b05-ab5e-1cec5b90b233': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"b05b231a-61e7-4742-95ce-f24192c627a3","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"f86ef32b-309f-43d1-b246-4b3229af4428","agent":"94193254-517f-4603-9e69-0e6f347f364e","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.1.0.000000000001': {
      Name: 'Antwortanalyse',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '94340911-4be7-47aa-bc9a-b7574c307209',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.1.0.000000000002': {
      Name: 'Korrespondenz',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '85cbd24a-d19c-4d0d-b092-72a092c9c4cb',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.1.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'OpenAI',
      Verbindung: 'Neu verbinden',
      Freigabe: 'Nur ich',
      Modelle: 'Kompakt',
      Aufgaben: 'Dokumente, Chat',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.2.0': {
      Konto: 'Musterkonto',
      'Verbundene Dienste': 'Mail, Drive, Sheets, Docs, Kalender',
      Ablage: 'Originale/{id}',
      'Name je Version': '{id}_{version}',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.2.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'Google',
      Kontoname: 'Vertrieb',
      Adresse: 'vertrieb@example.com',
      Dienste: 'E-Mail',
      'Ordner, Kalender und Listen': 'Posteingang',
      Berechtigung: 'Lesen',
      Richtung: 'Nur importieren',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.3.0': {
      Anzeigename: 'Musterperson',
      Signatur: 'M. Beispiel',
      Sprache: 'Deutsch',
      Zeitzone: 'Europe/Berlin',
      'Diktat anbieten': 'Nein',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.3.1': {
      'Name des Eintrags': 'Muster',
      Anzeigename: 'MR',
      Sprache: 'Deutsch',
      Datumsformat: '17.12.2026',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.4.0': {
      'Art der Erinnerung': 'Aufgabe',
      Zuständig: 'Ich',
      'Wartezeit in Tagen': '3',
      'Wann endet die Erinnerung?': 'Fachliche Antwort',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.4.1': {
      'Name des Eintrags': 'Muster',
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      'Ruhezeit ab': '20:00',
      'Ruhezeit bis': '07:00',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.5.0': {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil':
        'Mailtext, Anhänge, Tabelle lesen, Tabelle ändern, Wissen, Datei ablegen, Entwurf, Freigeben, Versandprobe, Aufgabe, Weitergabe',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.5.1': {
      'Name des Eintrags': 'Muster',
      Person: 'Mia · Vertrieb',
      Rolle: 'Lesen',
      'Sichtbare Bereiche': 'Vertrieb',
      Vorgänge: 'Lesen',
      Feldrechte: 'Verkaufschancen, Unternehmen, Kontakte, Aufgaben, Beträge',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.7.0': {
      Prüft: 'Ich',
      Freigabe: 'Je Empfänger',
      'Zulässige Aktion': 'Vorschlag, Entwurf',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.7.1': {
      'Name des Eintrags': 'Muster',
      Vorgang: 'Rabattantrag',
      'Schwelle in Prozent': '10',
      'Zulässige Genehmiger': 'Teamleitung',
      'Fehlende Zuständigkeit': 'Blockieren',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.8.0': {
      'Aufbewahrung in Tagen': '90',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.8.1': {
      'Name des Eintrags': 'Muster',
      Anmeldung: 'Bestehende Anmeldung',
      Sitzung: '15 Minuten',
      Aufbewahrung: '7 Tage',
      Umfang: 'Nur Fehler',
    },
    'office.r14.8b97f782-2b65-547a-8ee4-bc5fea23e745.sample': {
      profile: 'P-46a2441a-ff8a-4e29-ada6-51e526bf6055',
      account: 'MB-P-46a2441a-ff8a-4e29-ada6-51e526bf6055',
      brand: 'Privat · Kanzlei',
      primary: 'Akte Morgen',
      second: 'Akte Abend',
      code: 'Schreiben 17',
      num: 'AZ-17',
      site: 'Vorgang A',
      addr: 'einkauf.nord@gruppe.example',
      addrB: 'einkauf.sued@gruppe.example',
      recipient: 'ricardo@partner.example',
      scope: 'Nr. P-46a2441a-ff8a-4e29-ada6-51e526bf6055',
      subject: 'Akte',
      nameA: 'Einkauf Nord',
      folder: 'Ablage P-46a2441a-ff8a-4e29-ada6-51e526bf6055',
      pattern:
        '{Kundennummer}_{Bestellnummer}_{Belegdatum}_{Dokumentart}.{Endung}',
      table: '9f1881ed-3d77-4dc9-aba9-934877bf7092',
      field: '37aee65f-8e4f-4165-bcc0-dbad2a78114c',
      validFrom: '2025-01-01',
      validTo: '2028-12-31',
      kind: '1',
      price: '0',
      edition: '1',
    },
    'office.example.80e37c44-3609-50be-a810-879ba2a67ed9': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Regel","id":"ef527b46-49b1-4fb0-a91b-e655621e2c5f","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"97b0ffd7-b393-44cd-b401-b4b2987b9349","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"287b43b2-f152-4881-8675-4194eea555f1","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.a758cc6b-6802-5110-a2b8-b972c08a1485': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"6a19cafe-5788-4f2b-af1e-fbdcd9604970","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"2f7c7983-6570-4e33-9013-bf3a017ca4bf","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Rückfrage","id":"f78ba414-e29e-4f28-9235-108ff0f758d3","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"16cf5355-ab65-4ece-9528-d937fa0008b1","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.027a3d40-66f8-5b87-9b9b-4d040e7f9045': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"d026e42e-d90b-45c1-bbf7-7a4773551549","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"5e9c26d6-32ab-45c8-b9fb-81b5ad717388","agent":"94340911-4be7-47aa-bc9a-b7574c307209","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.1.0.000000000001': {
      Name: 'Messprüfung',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.1.0.000000000002': {
      Name: 'Korrespondenz',
      Anweisung:
        'Nur die Auswahl prüfen. Fundstelle nennen und bei Lücken nachfragen.',
      Aufgabe: 'Vergleichen',
      Modell: 'Kompakt',
      Skills: 'Extraktion, Abgleich, Formulierung',
      Werkzeuge: 'Postfach, Tabelle, PDF, Entwurf',
      Wissen: 'Profilwissen',
      Tabellen: 'Änderungen vorschlagen',
      Kennung: '6e37ad06-ee71-4342-a52a-797b66ad67af',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.1.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'OpenAI',
      Verbindung: 'Neu verbinden',
      Freigabe: 'Nur ich',
      Modelle: 'Kompakt',
      Aufgaben: 'Dokumente, Chat',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.2.0': {
      Konto: 'Musterkonto',
      'Verbundene Dienste': 'Mail, Drive, Sheets, Docs, Kalender',
      Ablage: 'Originale/{id}',
      'Name je Version': '{id}_{version}',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.2.1': {
      'Name des Eintrags': 'Muster',
      Anbieter: 'Google',
      Kontoname: 'Vertrieb',
      Adresse: 'vertrieb@example.com',
      Dienste: 'E-Mail',
      'Ordner, Kalender und Listen': 'Posteingang',
      Berechtigung: 'Lesen',
      Richtung: 'Nur importieren',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.3.0': {
      Anzeigename: 'Musterperson',
      Signatur: 'M. Beispiel',
      Sprache: 'Deutsch',
      Zeitzone: 'Europe/Berlin',
      'Diktat anbieten': 'Nein',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.3.1': {
      'Name des Eintrags': 'Muster',
      Anzeigename: 'MR',
      Sprache: 'Deutsch',
      Datumsformat: '17.12.2026',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.4.0': {
      'Art der Erinnerung': 'Aufgabe',
      Zuständig: 'Ich',
      'Wartezeit in Tagen': '3',
      'Wann endet die Erinnerung?': 'Fachliche Antwort',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.4.1': {
      'Name des Eintrags': 'Muster',
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      'Ruhezeit ab': '20:00',
      'Ruhezeit bis': '07:00',
      Zeitzone: 'Europe/Berlin',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.5.0': {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil':
        'Mailtext, Anhänge, Tabelle lesen, Tabelle ändern, Wissen, Datei ablegen, Entwurf, Freigeben, Versandprobe, Aufgabe, Weitergabe',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.5.1': {
      'Name des Eintrags': 'Muster',
      Person: 'Mia · Vertrieb',
      Rolle: 'Lesen',
      'Sichtbare Bereiche': 'Vertrieb',
      Vorgänge: 'Lesen',
      Feldrechte: 'Verkaufschancen, Unternehmen, Kontakte, Aufgaben, Beträge',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.7.0': {
      Prüft: 'Ich',
      Freigabe: 'Je Empfänger',
      'Zulässige Aktion': 'Vorschlag, Entwurf',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.7.1': {
      'Name des Eintrags': 'Muster',
      Vorgang: 'Rabattantrag',
      'Schwelle in Prozent': '10',
      'Zulässige Genehmiger': 'Teamleitung',
      'Fehlende Zuständigkeit': 'Blockieren',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.8.0': {
      'Aufbewahrung in Tagen': '90',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.8.1': {
      'Name des Eintrags': 'Muster',
      Anmeldung: 'Bestehende Anmeldung',
      Sitzung: '15 Minuten',
      Aufbewahrung: '7 Tage',
      Umfang: 'Nur Fehler',
    },
    'office.r14.7b0d13a1-897f-5909-ad8d-377e237e1f5e.sample': {
      profile: 'P-3c543a55-d30e-4361-9396-7ee4766db14e',
      account: 'MB-P-3c543a55-d30e-4361-9396-7ee4766db14e',
      brand: 'Werkstatt',
      primary: 'Werk West',
      second: 'Werk Ost',
      code: 'Einsatz 4711',
      num: 'G-4',
      site: 'Halle 3',
      addr: 'einkauf.nord@gruppe.example',
      addrB: 'einkauf.sued@gruppe.example',
      recipient: 'ricardo@partner.example',
      scope: 'Nr. P-3c543a55-d30e-4361-9396-7ee4766db14e',
      subject: 'Anlage',
      nameA: 'Einkauf Nord',
      folder: 'Ablage P-3c543a55-d30e-4361-9396-7ee4766db14e',
      pattern:
        '{Kundennummer}_{Bestellnummer}_{Belegdatum}_{Dokumentart}.{Endung}',
      table: '25915ed7-4a4f-4efe-a13d-c9bb675a2e9c',
      field: 'c011ba40-0a68-43af-a8f8-6d48ddbd089f',
      validFrom: '2025-01-01',
      validTo: '2028-12-31',
      kind: '2',
      price: '0',
      edition: '1',
    },
    'office.example.5d650c08-bb4a-58c0-acf0-ba144d974a6a': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Regel","id":"e14dca52-7294-40bb-8e4c-096f8f445443","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"f287f766-c570-49e9-976c-b4f1db1d7588","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"5c439f8b-38b7-43a3-82ab-54f562dc26ba","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.9bc15b03-3716-5718-a868-c54a24640985': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"dd925a36-8f3f-474b-9809-6a9c7314f4d7","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Entscheidung","id":"2c9e4e74-9b8b-4e42-b2f7-0c113e26d136","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Rückfrage","id":"ed660732-056f-476b-8b21-2eb5934ac91a","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"457604a9-bbd5-4412-8864-cc47bb792c5b","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
    'office.example.52ffb8f0-2db4-54d7-ac6f-7515d3bde318': {
      original:
        '{"conditions":["Profil passt"],"filter":"","except":"","logic":"Alle","parts":["Mailtext","Anhänge"],"steps":[{"type":"Agent","id":"2176fc53-1edb-4a3e-9495-b93e67abb66c","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true},{"type":"Zielaktion","id":"b385c647-993b-46c7-bcb2-c2108df032ce","agent":"8b5f5d29-7f3a-467f-9e9a-646f2ca1f1af","model":"Vom Agenten","instruction":"Nur ausgewählte Zeilen","scope":["Schlüssel","Wert","Beleg"],"action":"Vorschlag","days":2,"stop":"Fachliche Antwort","yes":"Weiter","no":"Rückfrage","many":"Rückfrage","after":"Weiter","rule":"Eindeutiger Treffer","pdf":true}],"review":"Einzeln","wait":3,"file":"Original","folder":"Originale/{id}","owner":"Ich","format":"Kurz mit Belegen","recipient":"Team · Muster","task":"Abweichung prüfen","communication":"Textvorschlag","payload":["Schlüssel","Wert","Beleg"],"subset":"Nur Abweichung","time":"09:00","repeat":"Werktags"}',
    },
  },
  flows: exampleFlows,
};
