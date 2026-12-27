# Schlüssel
<!-- kurz: Schlüsselübergabe mit Unterschrift beider Seiten, Rücknahme und Verlust – als PDF festgehalten. -->

## Wofür ist das Modul? {#wofuer}

Wer bekommt wann welchen Schlüssel, Transponder oder welche Karte – und zu welchen Bedingungen? Das Modul hält jede Übergabe wie ein Papierprotokoll fest: Beide Seiten unterschreiben auf dem Bildschirm, daraus entsteht ein PDF, das die Person per E-Mail bekommt. Rückgabe und Verlust bekommen ihr eigenes Protokoll. Ihr seht jederzeit, wer was hat und wen ihr um die Rückgabe bitten müsst.

Das Modul läuft allein. Ohne die Mitgliederverwaltung gibt es nur Vor- und Nachname; Personen ohne Clubwerk-Konto (Pächter, Reinigung, Handwerker) tragt ihr mit Name und Kontakt ein.

## Einrichten {#einrichten}

1. **Einstellungen › Module:** Schalter bei „Schlüssel“ einschalten. Mit „Demo“ könnt ihr das Modul vorher mit erfundenen Daten ausprobieren.
2. **Recht vergeben:** Unter Einstellungen › Benutzer & Rechte bekommt, wer Schlüssel ausgeben soll, das Recht „Schlüssel“ (z. B. der Platzwart).
3. **Bestand anlegen:** Reiter „Bestand“ › „+ Sorte“ (siehe unten).
4. **Bedingungen prüfen:** Reiter „Einstellungen“ › „Bedingungen“. Die Vorlage „Standard“ ist ein Vorschlag – bitte mit dem Vorstand abstimmen.
5. **Alte Nummern übernehmen** (nur mit Mitgliederverwaltung): Steht dort bei Mitgliedern eine „Schlüsselnummer“, bietet der Reiter „Ausgegeben“ an, sie zu übernehmen.

## Verwaltung {#verwaltung}

Die Seite „Schlüssel“ hat vier Reiter: **Ausgegeben**, **Bestand**, **Protokolle** und **Einstellungen**.

### Seite „Schlüssel“ {#schluessel}

![Die Seite „Schlüssel“ mit dem Reiter „Ausgegeben“: wer hat welchen Schlüssel, seit wann, mit welchem Pfand.](bild: seite=schluessel; tab=ausgegeben)

### Reiter „Ausgegeben“ {#schluessel-ausgegeben}

Eine Zeile je Person: Schlüssel mit Kennung, seit wann (und „bis“, wenn befristet), Pfand und Status. Am Handy stehen die Angaben als Karte untereinander.

- **Status:** „Ausgegeben“, „Befristet“, „Überfällig“ (Rückgabedatum vorbei), „Ausgetreten“ (das Mitglied ist ausgetreten oder tritt aus) oder „Ohne Protokoll“ (aus der Mitgliederverwaltung übernommen).
- **Filter:** „Alle“, „Zurückfordern“ (ausgetreten oder überfällig), „Befristet“ und „Mit Pfand“.
- **Hinweis oben:** Wer Schlüssel zurückgeben muss, steht im Kasten über der Liste – und auf der Übersicht der Verwaltung.
- **Excel:** Ausgaben, Bestand und eine Pfandliste mit Summe (so viel Pfand hält der Verein gerade).

#### Schlüssel ausgeben {#ausgeben}

![Das Fenster „Schlüssel ausgeben“: Person, Schlüssel, Rückgabe, Pfand, Bedingungen und Ort der Unterschrift.](bild: seite=schluessel; tab=ausgegeben; klick=#slNew; ziel=dialog)

1. **Empfänger/in:** Namen eintippen (ab zwei Buchstaben). Mit „Person ohne Clubwerk-Konto …“ tragt ihr stattdessen Vor- und Nachname und einen Kontakt (Telefon oder E-Mail) ein. Ist das Geburtsdatum bekannt und die Person minderjährig, kommt eine Unterschrift der erziehungsberechtigten Person dazu.
2. **Ausgegeben von:** vorbelegt mit dem angemeldeten Benutzer – änderbar, z. B. für den Platzwart.
3. **Schlüssel:** eine oder mehrere Sorten ankreuzen; Clubwerk nimmt je Sorte ein freies Stück.
4. **Rückgabe bis** (freiwillig) und **Pfand** (nur als „bar erhalten“ im Protokoll; Clubwerk bucht kein Geld).
5. **Bedingungen:** Vorlage wählen. Der Text wird beim Unterschreiben eingefroren – spätere Änderungen der Vorlage ändern alte Protokolle nie.
6. **Wo wird unterschrieben?** „Hier auf diesem Gerät“ (das Gerät der Empfängerin oder dem Empfänger reichen) oder „Am Vereinstablet mit Code“.

Danach zeigt das Fenster Zusammenfassung und Bedingungen. Die Person setzt den Haken „Gelesen und einverstanden“ und unterschreibt, ebenso die ausgebende Person. Mit „Verbindlich abschließen“ entsteht das Protokoll-PDF (Nummer wie „S-2026-014“, mit Prüfwert) im Tresor; wenn eine E-Mail-Adresse bekannt ist, geht es der Person zu. Ein abgeschlossenes Protokoll lässt sich nicht ändern – bei einem Fehler stornieren und neu ausgeben.

**Am Vereinstablet:** Clubwerk zeigt einen 6-stelligen Code (3 Stunden gültig). Am Tablet erscheint der Reiter „Schlüssel“, die Person gibt den Code ein, prüft, liest die Bedingungen und beide unterschreiben. Wer zu oft einen falschen Code eingibt, wird gesperrt; ihr bekommt eine Sicherheitswarnung. Nach zehn Fehlversuchen, egal von welchem Gerät, ist auch der Code selbst für 5 Minuten gesperrt. Ihr könnt warten oder in der Verwaltung sofort einen neuen Code erzeugen. Solange etwas wartet, steht die Zeile in der Liste als „Wartet auf Unterschrift“ – mit „Neuen Code erzeugen“ oder „Übergabe verwerfen“.

#### Rücknahme {#rueckgabe}

![Das Fenster „Rücknahme“: Stücke, Zustand, Pfand und die Unterschrift der annehmenden Person.](bild: seite=schluessel; tab=ausgegeben; klick=[data-det]; klick2=#slRet; ziel=dialog)

Der Knopf „Rücknahme“ an der Zeile öffnet das Rückgabeprotokoll. Ihr wählt, welche Stücke zurückkommen, den Zustand (in Ordnung oder beschädigt mit Notiz) und – wenn Pfand hinterlegt war – ob es bar zurückgezahlt, einbehalten (mit Grund) oder noch nicht erstattet ist. **Die Unterschrift der annehmenden Person ist Pflicht**, die des Rückgebers freiwillig (Schlüssel kommen oft per Briefkasten zurück). Das PDF ist die Quittung; die Stücke sind danach wieder vorrätig.

#### Verlust melden {#verlust}

Im Fenster „Rücknahme“ ganz unten: „Verlust melden …“. Datum, Umstände, Kosten (keine, bar erhalten oder noch offen) und die Unterschrift der annehmenden Person. Das Stück gilt danach als „verloren“. Ist die Sorte **sicherheitsrelevant**, bekommt der Vorstand eine rote Sicherheitswarnung (Push und E-Mail), sonst eine gelbe.

#### Einzelheiten {#einzelheiten}

Der Stift an der Zeile zeigt Schlüssel, Pfand und alle Protokolle der Ausgabe mit PDF. Hier könnt ihr **„Erinnerung schicken“** (E-Mail an die Person; **„Vorschau“** zeigt sie vorher, „An mich senden“ als Testmail), bei übernommenen Nummern **„Protokoll nachholen“** (mit Unterschriften, das Übergabedatum bleibt) und – ganz unten in eigener Zeile – **„Ausgabe stornieren …“**. Eine Stornierung braucht einen Grund, bekommt ein eigenes Protokoll und macht die Stücke wieder vorrätig; das alte Protokoll bleibt sichtbar, durchgestrichen.

### Reiter „Bestand“ {#schluessel-bestand}

![Der Reiter „Bestand“: Sorten mit „2 von 6 vorrätig“, ausgegebenen und verlorenen Stücken.](bild: seite=schluessel; tab=bestand)

Eine Zeile je **Sorte** (z. B. „Nr. 08 Clubhaus Haupteingang“, 10 Stück) mit vorrätig, ausgegeben und verloren.

![Das Fenster einer Sorte: Kennung, Bezeichnung, Art, „Schließt“, Pfand, Sicherheitsrelevant und die Stücke.](bild: seite=schluessel; tab=bestand; klick=[data-te]; ziel=dialog)

- **+ Sorte:** Kennung (z. B. 08 oder T-14), Bezeichnung, Art (Schlüssel, Transponder/Chip, Karte, Sonstiges), „Schließt“ (Freitext), Pfand-Vorgabe, Anzahl Stück und die Notiz.
- **Sicherheitsrelevant:** Häkchen für Generalschlüssel und Haupteingang – ein Verlust löst eine rote Sicherheitswarnung aus.
- **Stück:** Im Fenster der Sorte seht ihr jedes Stück mit Status. „Gesperrt“ vermerkt nur, dass ein Transponder in einem fremden System deaktiviert wurde (Clubwerk schaltet nichts). „Ausmustern“ nimmt ein Stück aus dem Bestand. „Stück ergänzen“ legt neue an.
- **Löschen** geht nur für Sorten ohne Protokoll.

### Reiter „Protokolle“ {#schluessel-protokolle}

![Der Reiter „Protokolle“: Nummer, Art, Person und Datum mit PDF.](bild: seite=schluessel; tab=protokolle)

Alle Protokolle (Ausgabe, Rückgabe, Verlust, Stornierung) mit Nummer, Person, Datum und PDF. Stornierte Ausgaben stehen durchgestrichen da.

### Reiter „Einstellungen“ {#schluessel-einstellungen}

#### Bedingungen {#bedingungen}

![Die Karte „Bedingungen“ mit den Vorlagen.](bild: seite=schluessel; tab=einstellungen; ziel=[data-card="bedingungen"])

Mehrere Vorlagen sind möglich (z. B. „Standard“, „Trainer und Pächter“). Platzhalter: `{Verein}`, `{Höchstbetrag}` und `{Frist}`. Der Text gilt nur für neue Ausgaben. Das ist keine Rechtsberatung – bitte mit dem Vorstand abstimmen.

#### Verlust und Aufbewahrung {#aufbewahrung}

![Die Karte „Verlust und Aufbewahrung“.](bild: seite=schluessel; tab=einstellungen; ziel=[data-card="verlust"])

„Höchstbetrag bei Verlust“ steht in den Bedingungen. Laufende Ausgaben bleiben immer gespeichert. Danach werden Protokoll, Unterschriften und PDF zusammen gelöscht: ohne Pfand nach 36 Monaten (3 Jahre), mit Pfand oder Kosten nach 120 Monaten (10 Jahre) – einstellbar von 12 bis 120 Monaten, auch unter Einstellungen › Datenschutz.

#### E-Mail {#email}

Das Protokoll geht als PDF an die Person, wenn ihre Adresse bekannt ist (bei Mitgliedern aus der Mitgliederverwaltung, sonst aus dem Kontaktfeld). Optional eine Kopie an eine feste Adresse (z. B. Vorstand). Ohne eingerichtetes Postfach (Einstellungen › Postfach) bleibt es beim Herunterladen oder Ausdrucken.

#### Einstellungen übertragen {#uebertragen}

Export und Import enthalten nur Sorten, Vorlagen und Einstellungen – nie Personen, Ausgaben oder Unterschriften.

## Tablet und App {#tablet-app}

**Tablet:** Der Reiter „Schlüssel“ erscheint nur, solange eine Übergabe mit Code auf die Unterschrift wartet. Code eingeben, Übergabe prüfen, Bedingungen lesen, „Gelesen und einverstanden“ ankreuzen, beide unterschreiben, „Verbindlich abschließen“. Nach 4 Minuten ohne Eingabe kehrt das Tablet von selbst zum Start zurück.

**App:** Mitglieder sehen in der Mitglieder-App nichts von diesem Modul. Ihr Protokoll kommt per E-Mail.

## Rechte {#rechte}

| Recht | Was es erlaubt |
|---|---|
| Schlüssel | Bestand, Ausgabe, Rücknahme, Verlust, Protokolle (PDF und Unterschriften), Einstellungen und Excel. |

## Zusammenspiel mit anderen Modulen {#zusammenspiel}

- **Mitgliederverwaltung:** Die Protokolle erscheinen im Reiter „Dokumente“ des Mitglieds (ohne Kopie). Im Austritts-Fenster steht „Hat noch Schlüssel …“. Ein Mitglied mit ausgegebenem Schlüssel lässt sich nicht endgültig löschen. Das Feld „Schlüsselnummer“ wird durch einen Hinweis ersetzt.
- **Übersicht der Verwaltung:** Hinweis, wer Schlüssel zurückgeben muss.
- **Sicherheitswarnungen:** Verlust und falsche Codes am Tablet melden sich dort.
- **Datenschutz:** Löschfristen, Auskunft und Verzeichnis der Verarbeitungstätigkeiten (Einstellungen › Datenschutz).
