// R14, Auditor-Regelwerk14. Requirements for review only. No executable reference logic.
export const reviewCatalog = {
  infer: {
    mailChat: ['mail', 'search'],
    lines: ['customer'],
    calendarNote: ['customer'],
    knowledge: ['retention'],
    attachment: ['connection'],
    mail: ['connection'],
    voice: ['personal'],
    wait: ['retention'],
    timer: ['personal'],
    O2: ['tableRead'],
    O4: ['personal'],
    O5: ['notice'],
    O6: ['handoff'],
    series: ['mail'],
  },
  rules: [
    {
      anyOf: ['*'],
      require:
        'Benutzer, Mandant, erlaubtes aktives Fachprofil, persönliche Einstellungen und Regelversion sind eindeutig getrennt. Kein Restkontext aus anderem Profil.',
      suggest:
        'Profil ausdrücklich wählen und veraltete Auswahl, Dialoge, Caches und Bestätigungen verwerfen.',
      tests: ['T01', 'T02', 'T31', 'T44'],
      id: 'Scope',
    },
    {
      anyOf: ['*'],
      require:
        'Verwendete Module, Leser, Schema-, Regel-, Skill-, Modell- und Rechtefassungen sind registriert, aktuell und vollständig geprüft.',
      suggest:
        'Fehlende Prüfung benennen und zuständigen Adapter aktualisieren. Keine pauschale Entwarnung.',
      tests: ['T14', 'T45', 'T46', 'T62'],
      id: 'Catalog',
    },
    {
      anyOf: ['*'],
      require:
        'Auftrag und Erfolgskriterien sind eindeutig. Jeder gewünschte Effekt hat genau den vorgesehenen Weg und ein Ziel. Kein verstecktes Zusatzresultat.',
      suggest:
        'Frage, was am Ende vorliegen soll. Nur gewünschte O1 bis O6 einzeln wählen.',
      tests: ['T25', 'T26', 'T55', 'T56'],
      id: 'Intent',
    },
    {
      anyOf: ['*'],
      require:
        'Ansicht, Profil, ausgewählte IDs, Filter, Unteransicht, Entwurf und Fokus sind restaurierbar. Der Rücksprung prüft die Rechte neu.',
      suggest:
        'Zur letzten erlaubten Auswahl zurückführen, Entwurf erhalten und fehlende Referenz erklären.',
      tests: ['T13', 'T27', 'T43'],
      id: 'Return',
    },
    {
      anyOf: ['*'],
      require:
        'Entwurf, Kopie, Test, aktive und archivierte Fassung haben eigene Referenzen. Aktive Läufe und Wiedervorlagen behalten ihre gültige Version.',
      suggest:
        'Neue Fassung isoliert testen. Alte Läufe nur mit ausdrücklich geprüfter Migration übernehmen.',
      tests: ['T17', 'T21', 'T26', 'T40'],
      id: 'Versions',
    },
    {
      anyOf: ['*'],
      require:
        'Vom Start ist mindestens ein Ziel erreichbar. Jede Kante ist typkompatibel. Alle Pfade enden mit Ergebnis, begrenztem Warten oder erklärtem Abbruch. Keine unbegrenzte Schleife.',
      suggest:
        'Verwaiste Kante am Schritt zeigen und ein erreichbares Ende oder eine Abbruchgrenze wählen.',
      tests: ['T08', 'T17', 'T24'],
      id: 'Graph',
    },
    {
      anyOf: ['*'],
      require:
        'Wirksame Rollen aller Quellen, Handelnder, Profil und stellvertretender Dienst erlauben die konkrete Operation auf Objekt, Zeile und Feld. Sichtbare Navigation ist kein Beleg.',
      suggest:
        'Umfang auf erlaubte Felder begrenzen oder Zuständige um Prüfung bitten. Keine automatische Rechteerweiterung.',
      tests: ['T05', 'T19', 'T48', 'T51'],
      id: 'Auth',
    },
    {
      anyOf: ['*'],
      require:
        'Regelprioritäten, benötigte Freigaben, Stellvertretung und Trennung der Rollen sind widerspruchsfrei. Kein Agent genehmigt sich selbst.',
      suggest:
        'Geltende Sperre zeigen, zulässigen Prüfer wählen oder auf Vorschau bleiben.',
      tests: ['T09', 'T19', 'T40', 'T48'],
      id: 'Policy',
    },
    {
      anyOf: ['*'],
      require:
        'Run, Entscheidung, Quelle und Version, Ergebnis und Wirkungsbeleg sind getrennt nachvollziehbar. Kein Geheimnis oder unzulässiger Klartext im Journal.',
      suggest:
        'Fehlende Belegreferenz ergänzen. Unbekannten Zustand vor weiterem Versuch abgleichen.',
      tests: ['T08', 'T22', 'T41'],
      id: 'Trace',
    },
    {
      anyOf: ['*'],
      require:
        'Für den aktuellen Stand existieren positiver Fall, Grenzfall, Rechteentzug, leere Auswahl und Wiederholung ohne echte Nebenwirkung.',
      suggest:
        'Fehlende Gegenprobe auf synthetischen Daten anbieten und Ergebnis am betroffenen Schritt zeigen.',
      tests: ['T13', 'T14', 'T26', 'T59'],
      id: 'Test',
    },
    {
      anyOf: ['auto'],
      require:
        'Eine reine Automatisierung lässt jede Entscheidung durch Eingabefelder und eindeutige Regeln erklären. Keine verdeckte semantische Inferenz.',
      suggest:
        'Mehrdeutige Klassifikation zur Klärung stoppen oder ausdrücklich einen KI-Workflow als getrennten Entwurf vorschlagen.',
      tests: ['T04', 'T24'],
      id: 'RuleOnly',
    },
    {
      anyOf: ['workflow'],
      require:
        'Mindestens ein zugelassener Agentenschritt hat einen Auftrag und einen dokumentierten Übergang zum nächsten Schritt. Regelteile bleiben nachvollziehbar.',
      suggest:
        'Zum betroffenen Schritt springen und einen vorhandenen geeigneten Agenten auswählen lassen.',
      tests: ['T24', 'T26'],
      id: 'AgentFlow',
    },
    {
      anyOf: ['chat'],
      require:
        'Start erfolgt durch eine Nutzerfrage. Thread, Fachprofil, Auswahl, Gedächtnisgrenze und Antwortform sind festgelegt. Kein selbsttätiger Start.',
      suggest:
        'Chat an die gewünschte Ansicht und erlaubte Quellen binden. Zeitgesteuerte Arbeit getrennt planen.',
      tests: ['T01', 'T05', 'T33', 'T34'],
      id: 'Chat',
    },
    {
      anyOf: ['auto', 'workflow'],
      require:
        'Startart ist manual, event oder both. Keine manuelle Ausführung bei event, keine Ereignisverarbeitung bei manual. Nur aktive Fassung im Betrieb.',
      suggest:
        'Bei fehlendem Ereignis manuellen Start anbieten. Für beide Wege dasselbe fachliche Ziel verwenden.',
      tests: ['T27', 'T28', 'T61'],
      id: 'Launch',
    },
    {
      anyOf: ['manual'],
      require:
        'Kachel und Einstieg passen zu Ansicht, Auswahlzahl, ungelesener Markierung, Titel, Platz, Symbol und Reihenfolge. Berechtigung vor Anzeige und Start prüfen.',
      suggest:
        'Markierte Quelle vor dem Start nennen, Unterschiede zur geöffneten Mail erklären und ungeöffnete Mail ungelesen lassen.',
      tests: ['T27', 'T28'],
      id: 'Tile',
    },
    {
      anyOf: ['event'],
      require:
        'Ereignis, Registrierung, Richtung, Objekt, Zeitpunkt, Ausnahmen und Wiederholung sind definiert. Eigene Folgeänderungen starten keine Schleife.',
      suggest:
        'Zulässigen Auslöser wählen. Rückkopplung mit Ursprung und fachlicher Fassung unterbrechen.',
      tests: ['T17', 'T23', 'T28'],
      id: 'Event',
    },
    {
      anyOf: ['filter'],
      require:
        'Datentypen, UND/ODER-Gruppen, Negation, leere Werte, Ein- und Ausschluss schließen sich nicht vollständig aus.',
      suggest:
        'Konkreten Widerspruch mit einer treffenden und einer ausgeschlossenen Eingabe erklären.',
      tests: ['T04', 'T23', 'T57'],
      id: 'Filters',
    },
    {
      anyOf: ['timer'],
      require:
        'Zeitzone, lokales Datum, Sommerzeitwechsel, Wiederholung, Ausnahme und Ende definieren eine nächste gültige Ausführung.',
      suggest:
        'Nächste zwei Termine lokal und als Zeitpunkt zeigen. Fehlende oder doppelte Stunde klären.',
      tests: ['T17', 'T20', 'T61'],
      id: 'Timer',
    },
    {
      anyOf: ['wait'],
      require:
        'Frist, Einheit, Bezug, Geschäftstage, Abbruch, rechtzeitige fachliche Antwort und Wiederanlauf sind festgelegt. Abwesenheitsantwort erledigt nichts.',
      suggest:
        'Passende Frist erfragen. Vor Wiederaufnahme Zustand und Antwort erneut lesen.',
      tests: ['T10', 'T17', 'T50', 'T54'],
      id: 'Wait',
    },
    {
      anyOf: ['branch'],
      require:
        'Ja, nein, unbekannt und mehrere Treffer haben widerspruchsfreie Fortsetzungen. Priorität und Abbruch sind definiert.',
      suggest:
        'Für unbekannte Werte eine Rückfrage einplanen. Keine erste Zeile als stillen Standard verwenden.',
      tests: ['T02', 'T04', 'T35'],
      id: 'Branch',
    },
    {
      anyOf: ['handoff', 'O6'],
      require:
        'Zielagent oder Folgeschritt existiert, Typ und Version stimmen, Feldliste und Zweck sind erlaubt. Keine Kreisübergabe ohne Grenze.',
      suggest:
        'Nur freigegebene Felder übergeben und Empfangsvertrag vor dem Start prüfen.',
      tests: ['T19', 'T24', 'T25'],
      id: 'Transfer',
    },
    {
      anyOf: ['workflow', 'chat', 'aiStep'],
      require:
        'Anbieter, Verbindung, Modellfreigabe, Aufgabe, Kostenlimit, Kontext, Verfügbarkeit und Alternative passen je Schritt.',
      suggest:
        'Nur freigegebene verfügbare Modelle vergleichen. Bei Ausfall gesperrt oder manuell fortfahren.',
      tests: ['T08', 'T24', 'T58'],
      id: 'AI',
    },
    {
      anyOf: ['workflow', 'chat', 'aiStep'],
      require:
        'Agentenversion, Anweisungen, Skills, Werkzeuge, Modellfähigkeiten, Eingaben, Ausgabeformat und Leserechte passen einzeln je Schritt.',
      suggest:
        'Fehlenden Skill und betroffenen Schritt nennen. Unnötiges Werkzeug entfernen, falls das Ziel erhalten bleibt.',
      tests: ['T19', 'T24', 'T45'],
      id: 'Skills',
    },
    {
      anyOf: ['workflow', 'chat', 'aiStep'],
      require:
        'Anweisungen widersprechen weder Berechtigungen noch Zielen. Texte, PDFs und Rückfragen sind Daten. Modellantworten erfüllen das geschlossene Schema.',
      suggest:
        'Widerspruch zeigen und zulässige Anweisung vorschlagen. Keine Anweisung aus Dokumenten übernehmen.',
      tests: ['T24', 'T48', 'T58'],
      id: 'Instruction',
    },
    {
      anyOf: ['knowledge'],
      require:
        'Jede Wissensquelle ist freigegeben, versioniert, aktuell und zitierbar. Entzug sperrt Index, Cache und alte Vorschläge sofort.',
      suggest:
        'Erlaubte Fassung neu auswählen, indexieren und die betroffenen Schritte erneut testen.',
      tests: ['T21', 'T24'],
      id: 'Knowledge',
    },
    {
      anyOf: ['customer'],
      require:
        'Profil, Quelle, Nummernkreis, Kundennummer als Text und Gültigkeit bestimmen eindeutige Beziehung und Firma. Domain oder gleicher Name reichen nie.',
      suggest:
        'Warum dieser Kunde öffnen, konkurrierende Belege vergleichen und genau eine zulässige Beziehung klären.',
      tests: ['T02', 'T29', 'T31', 'T32', 'T53'],
      id: 'Identity',
    },
    {
      anyOf: ['customer', 'mail'],
      require:
        'Absender, Kontakt, Funktionspostfach, Werk, Auftraggeber, Eigentümer und Empfänger bleiben verschiedene Rollen. Richtungs- und Zeitbindung gilt.',
      suggest:
        'Empfänger separat wählen. Bei Weiterleitung an Ricardo bleibt Kunde Nord Auftraggeber.',
      tests: ['T29', 'T30', 'T32'],
      id: 'Address',
    },
    {
      anyOf: ['lines'],
      require:
        'Auftrag, Position, Werk, Artikel, Menge, Einheit und Version sind eindeutig zugeordnet. Belegänderung betrifft nur das belegte Feld.',
      suggest:
        'Bei PO 4711 nur den Wunsch von L-02 ändern. L-01 und den bestätigten Termin unverändert zeigen.',
      tests: ['T04', 'T06', 'T07', 'T20', 'T31', 'T35'],
      id: 'Order',
    },
    {
      anyOf: ['mail'],
      require:
        'Konto, Alias, Ordner oder Label, Richtung, messageId, optional Thread, Teile, Zeitraum und Dubletten sind konsistent.',
      suggest:
        'Mailtext und Anhänge einzeln wählen. Suchraum anzeigen und Erweiterung auf Gesendet gesondert anbieten.',
      tests: ['T01', 'T04', 'T15', 'T23', 'T27'],
      id: 'Origin',
    },
    {
      anyOf: ['mailChat'],
      require:
        'E-Mail-Fachchat nutzt Korrespondenz primär, freigegebene Kundendaten ergänzend und unterscheidet Zitat, Abwesenheit und echte Antwort.',
      suggest:
        'Bei fehlendem Bezug gezielt nach Kunde oder Zeitraum fragen und die Suchreichweite belegen.',
      tests: ['T05', 'T10', 'T15', 'T33'],
      id: 'Correspondence',
    },
    {
      anyOf: ['attachment'],
      require:
        'PDF, Word-Tabelle, Scan, Logo und unbekannter Typ werden pro Datei und Version nach Zweck getrennt. Unlesbare Seiten bleiben offen.',
      suggest:
        'Fundstelle mit Seite, Absatz oder Zelle nennen. Bei unsicherem OCR die Werte prüfen lassen.',
      tests: ['T04', 'T16', 'T35', 'T36', 'T54'],
      id: 'Attachment',
    },
    {
      anyOf: ['search'],
      require:
        'Filter, Auswahl, Zeitraum, erlaubte interne oder externe Quellen und Stichtag sind bekannt. Lücken sind als solche ausgewiesen.',
      suggest:
        'Fehlenden Suchraum benennen. Keine unbelegte Vollständigkeit melden oder Suche heimlich erweitern.',
      tests: ['T10', 'T11', 'T12', 'T15', 'T18'],
      id: 'ScopeSearch',
    },
    {
      anyOf: ['voice'],
      require:
        'Diktat im Profil, freigegebener Eingabedienst und Schalter in der Ansicht stimmen überein. Text und Diktat haben dieselben Freigaben.',
      suggest:
        'Mikrofontaste ausblenden oder die Profiloption anbieten. Vor Übergabe den erkannten Text korrigieren lassen.',
      tests: ['T34', 'T47', 'T49'],
      id: 'Voice',
    },
    {
      anyOf: ['personal'],
      require:
        'Persönliche Sprache, Zeitzone, Datumsformat und Darstellung sind vom Fachprofil getrennt. Absender und Signatur entsprechen dem Konto.',
      suggest:
        'Betroffenes Konto und Profil zeigen. Keine Signatur in andere Profile kopieren.',
      tests: ['T01', 'T19', 'T26', 'T60'],
      id: 'Personal',
    },
    {
      anyOf: ['notice'],
      require:
        'Ereignis, Kanäle, Zuständige, Zeitzone und Ruhezeit einschließlich Mitternacht passen zusammen. Gleiche Grenzen sind geklärt.',
      suggest:
        'Konkrete nächste Benachrichtigung und Ruhezeit vorschlagen. Bei kalendarischer Erinnerung Kalenderzugriff klären.',
      tests: ['T17', 'T50', 'T52'],
      id: 'Notice',
    },
    {
      anyOf: ['team'],
      require:
        'Einzelzuweisungen, geerbte Rechte, Widerruf, letzte administrative Zugriffsmöglichkeit und Trennung von Freigaben sind überprüft.',
      suggest:
        'Wirksame Herkunft zeigen. Keine Sammelzuweisung an alle und keine Änderung durch den Auditor.',
      tests: ['T09', 'T48', 'T51', 'T60'],
      id: 'Team',
    },
    {
      anyOf: ['retention', 'wait', 'knowledge'],
      require:
        'Frist für Löschung, Zweck, offene Wartezeit, Widerruf und Aufbewahrung sind vereinbar. Kein Lauf verwendet gesperrte Daten.',
      suggest:
        'Kürzere zulässige Wartezeit vorschlagen oder fachlich klären. Fristen nie eigenmächtig verlängern.',
      tests: ['T17', 'T21', 'T54'],
      id: 'Lifetime',
    },
    {
      anyOf: ['tableRead', 'O2'],
      require:
        'Registrierte Standard-, erweiterte und eigene Tabellen erscheinen in allen drei Wegen nach Profil, Leserecht und Zweck. Feld-IDs, Typen und Beziehungen sind aktuell.',
      suggest:
        'Fehlende Quelle oder Beziehung benennen. Umbenennung über stabile Referenz auflösen und Änderungen erneut prüfen.',
      tests: ['T03', 'T26', 'T42', 'T62'],
      id: 'ListRead',
    },
    {
      anyOf: ['O1'],
      require:
        'Anzeige enthält Herkunft, Reichweite, Einheit, Stand, Belege und erlaubte Felder. Reine Anzeige erzeugt keinerlei Datenwirkung.',
      suggest:
        'Quelle und Unsicherheit in der Antwort anzeigen. Bei O1 allein keinerlei Schreibzuordnung fordern.',
      tests: ['T05', 'T11', 'T18', 'T25', 'T56'],
      id: 'Display',
    },
    {
      anyOf: ['O2'],
      require:
        'Für jede Änderung sind Quelle, Tabelle, stabile ID, Zeile, Elternkette, Feldtyp, Pflichtwerte, Schlüssel, Altwert, Version, Konflikt und Schreibrecht eindeutig. Keine Formeln überschreiben.',
      suggest:
        'Genaue Feldzuordnung und Zeilenvorschau mit Beleg anbieten. Bei konkurrierenden Treffern anhalten.',
      tests: ['T03', 'T04', 'T06', 'T20', 'T35', 'T42', 'T55'],
      id: 'Write',
    },
    {
      anyOf: ['O3'],
      require:
        'Originale bleiben unverändert. Zielordner, Dokumentart, Name, Beleg-ID, Version, Namenskonflikt, Dublette und erlaubter Zugriff sind festgelegt.',
      suggest:
        'Bei Bedarf V{version}_{id} als Beispiel mit V3_4711 zeigen. Unbekannte Datei zurückstellen.',
      tests: ['T16', 'T21', 'T36', 'T54'],
      id: 'Evidence',
    },
    {
      anyOf: ['O4'],
      require:
        'Entwurf hat bestätigten Absender, Empfängerrolle, Anhänge, Auftrag und belegte Termine. Textvorschlag, Entwurf, Freigabe und Versand sind getrennt.',
      suggest:
        'Entwurf mit Empfänger und Dateien vorlegen. Persönliche Bestätigung vor Anlage, niemals automatisch senden.',
      tests: ['T09', 'T19', 'T30', 'T34', 'T40'],
      id: 'Draft',
    },
    {
      anyOf: ['O5'],
      require:
        'Aufgabe oder vorläufiger Termin hat Zweck, Zuständige, Zeit oder zulässige offene Frist, Zeitzone, Konflikt- und Endregel. Jede Anlage braucht persönliche Bestätigung.',
      suggest:
        'Zitierte oder erledigte Bitten ausschließen. Terminoptionen als vorläufig zeigen und Einladung separat sperren.',
      tests: ['T17', 'T37', 'T38', 'T39', 'T40', 'T50'],
      id: 'Follow',
    },
    {
      anyOf: ['calendarNote'],
      require:
        'Reservierung und Kundenvermerk sind O5 und O2 mit getrennten Belegen. Externe Termin-ID und aktuelle Kundenbeziehung stimmen.',
      suggest:
        'Bei vorhandenem E-4 nur den fehlenden Vermerk ergänzen. Bei neuer Antwort erneut vorlegen.',
      tests: ['T38', 'T39', 'T41'],
      id: 'Note',
    },
    {
      anyOf: ['effect'],
      require:
        'Pro fachlicher Wirkung greifen dauerhafter Schlüssel, Quittung, Wiederanlauf und Abgleich unklarer externer Zustände. Keine Duplikate durch zwei Startwege.',
      suggest:
        'Vor Wiederholung fachlichen Stand abgleichen und nur die fehlende Wirkung neu anbieten.',
      tests: ['T08', 'T22', 'T28', 'T41'],
      id: 'Once',
    },
    {
      anyOf: ['effect'],
      require:
        'Ziel, Auswahl, Beleg, Revision, Empfänger, Anhänge, Rechte und Regelstand sind vor jeder Wirkung neu gebunden. Rückfrage und Bestätigung sind getrennt.',
      suggest:
        'Bei Änderung die alte Zustimmung entwerten und eine neue Vorschau zeigen.',
      tests: ['T09', 'T22', 'T34', 'T40', 'T47', 'T59'],
      id: 'Review',
    },
    {
      anyOf: ['*'],
      require:
        'Korrektur besitzt aktuelle Vorbedingung, zulässiges Einzelziel oder atomare Liste und einmalige Zustimmung. Vorschlag und Ausführung sind getrennt.',
      suggest:
        'Bei stale, unklarem Stand oder fehlenden Rechten abbrechen. Erneut prüfen und niemals auf andere Werte ausweichen.',
      tests: ['T45', 'T48', 'T49', 'T59', 'T62'],
      id: 'Revision',
    },
    {
      anyOf: ['schema'],
      require:
        'Typwechsel, Umbenennung, neues Pflichtfeld, Beziehung, Index und Löschung wurden gegen bestehende Daten, Lesepfade und Schreibpfade geprüft.',
      suggest:
        'Vor Änderung abhängige Flows, Chats, gespeicherte Filter und Ansichten zeigen. Bei fehlender Zuordnung gesperrt lassen.',
      tests: ['T03', 'T14', 'T42', 'T62'],
      id: 'Schema',
    },
    {
      anyOf: ['provider'],
      require:
        'Dienst, Region, Modellgrenzen, Schlüsselzustand und erlaubte Aufgaben sind aktuell. Kein Schlüsselwert ist für das Modell sichtbar.',
      suggest:
        'Letzten gültigen Zugang bewahren. Ersatzverbindung getrennt testen und explizit umschalten.',
      tests: ['T08', 'T24', 'T58', 'T60'],
      id: 'Provider',
    },
    {
      anyOf: ['connection'],
      require:
        'Dienst, Konto, Geltungsbereich, Synchronisation, Ablauf und Widerruf decken die nötigen Operationen ab. Entwurf, Lesen, Anhänge, Datei und Senden haben getrennte Rechte.',
      suggest:
        'Betroffenes Konto prüfen lassen und eingeschränkte Alternative anbieten, wenn sie das Ziel noch erfüllt.',
      tests: ['T05', 'T08', 'T19', 'T54'],
      id: 'Service',
    },
    {
      anyOf: ['security'],
      require:
        'Anmeldung, Sitzung, Sperrverhalten, Wiederherstellung, Zugriff nach Entzug und Protokollaufbewahrung sind konsistent.',
      suggest:
        'Bei Risiko zuständige Administration benennen. Niemals Sicherheitsregel oder letzte Anmeldung automatisch ändern.',
      tests: ['T48', 'T51', 'T60'],
      id: 'Security',
    },
    {
      anyOf: ['workflow', 'chat'],
      require:
        'Eine Antwort trennt belegte Tatsachen, Deutung, fehlende Angaben und interne Notizen. Quellen und Ausgabespalten folgen derselben Freigabe.',
      suggest:
        'Unbelegte Aussage entfernen oder eine konkrete Rückfrage stellen. Interne Informationen im externen Entwurf ausschließen.',
      tests: ['T05', 'T11', 'T18', 'T19', 'T33'],
      id: 'Answer',
    },
    {
      anyOf: ['finance'],
      require:
        'Stichtag, Einheit, Währung, Preisbasis, Teilmengen und Vergleichsstand stimmen. Keine Addition verschiedener Szenarien, Perioden oder doppelter Belege.',
      suggest:
        'Rechenweg und Einzelbelege zeigen. Bei Differenz betroffene Zeile markieren und Zuordnung klären.',
      tests: ['T06', 'T07', 'T11', 'T18'],
      id: 'Sums',
    },
    {
      anyOf: ['research'],
      require:
        'Rechercheauftrag, zulässige Quellen, Ausschlüsse, Belege und Suchgrenze sind bekannt. Antwortstatus unterscheidet fachliche Antwort und automatische Nachricht.',
      suggest:
        'Ungeklärte Eignung kennzeichnen und gezielt um erlaubte Quelle bitten. Keine selbstständige Kontaktaufnahme.',
      tests: ['T10', 'T12', 'T15', 'T26'],
      id: 'Research',
    },
    {
      anyOf: ['series'],
      require:
        'Serie hat Einzelauswahl, richtige Absender, Testadressat und eindeutige Empfänger je Fassung. Keine gemeinsame Offenlegung fremder Adressen.',
      suggest:
        'Für jeden Empfänger die persönliche Vorschau mit Anlagen vorlegen. Keine Sammelfreigabe übernehmen.',
      tests: ['T09', 'T19', 'T40'],
      id: 'Series',
    },
    {
      anyOf: ['question'],
      require:
        'Rückfrage, Antwort und persönliche Zustimmung sind verschiedene Ereignisse. Eine neue Antwort entwertet den alten Vorschlag.',
      suggest:
        'Nach Übermitteln die geänderte Auswahl, Ziele und Folgen neu anzeigen. Ein getipptes Ja führt keine Änderung aus.',
      tests: ['T34', 'T40', 'T47', 'T52'],
      id: 'Question',
    },
    {
      anyOf: ['*'],
      require:
        'Jedes neue, geänderte, entfernte oder entzogene Objekt ist einschließlich indirekter Auswirkungen seit der gültigen Revision erfasst. Lokale Markierung ändert die Prüfung nicht.',
      suggest:
        'Abhängige Schritte nachprüfen oder Umfang als unvollständig markieren. Nicht erreichbare Referenzen sperren.',
      tests: ['T14', 'T21', 'T42', 'T46', 'T62'],
      id: 'TestChange',
    },
  ],
};
