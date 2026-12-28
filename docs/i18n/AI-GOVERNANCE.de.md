# KI-Governance

> Übersetzung des englischen Originals (`AI-GOVERNANCE.md`); die englische Fassung ist maßgeblich.

Die QCR Workbench kann optional KI-Modelle nutzen. Im Rahmen des NIST AI RMF,
der ISO/IEC 42001 und des EU AI Act ist diese Anwendung ein **Betreiber
(Deployer)** von General-Purpose-Modellen Dritter, kein Anbieter: Sie liefert
kein Modell aus und trainiert nichts, und der Benutzer wählt jedes verwendete
Modell selbst aus. Bei den meisten Anbietern hinterlegt der Benutzer auch die
Zugangsdaten. Die einzige Ausnahme ist die kostenlose Option der gehosteten
Website, bei der der Betreiber der Website ein Modell eines Dritten ohne
Schlüssel bereitstellt (Grundsatz 5).

## Grundsätze (im Code durchgesetzt, nicht nur als Richtlinie)

1. **KI rechnet niemals selbst.** Jedes quantitative Ergebnis —
   FAIR-Zerlegung, erwarteter Verlust, Monte-Carlo-Statistiken,
   Maßnahmenökonomie — wird deterministisch in `src/lib/qcr/` berechnet.
   KI-Prompts *betten* die bereits berechneten Zahlen *ein*
   (`src/lib/qcr/aiFeatures.js`) und weisen das Modell an, keine Zahlen zu
   erfinden oder neu zu berechnen. Ein KI-Ausfall ändert nichts an der Analyse.
2. **Mensch in der Schleife für alles, was in das Modell eingeht.**
   KI-vorgeschlagene Scoping-Annahmen werden in der Benutzeroberfläche
   zwischengelagert und gelangen erst dann in das Szenario, wenn der Benutzer
   jede einzelne bestätigt. Das KI-Narrativ ist ein gekennzeichneter Entwurf,
   der dem Bericht beigefügt wird; es verändert niemals Schätzungen,
   Ergebnisse oder das Scoping des Szenarios.
3. **Transparenz und Herkunftsnachweis** (Muster nach Art. 50 EU AI Act). Jede
   KI-Ausgabe wird mit einem ausdrücklichen KI-Hinweisbanner dargestellt;
   Anbieter, Modell und Zeitstempel werden auf dem gespeicherten Narrativ
   vermerkt, in der Benutzeroberfläche angezeigt, in das Prüfprotokoll
   geschrieben und in den Offenlegungsblock des heruntergeladenen Berichts
   aufgenommen.
4. **Erkennung veralteter Inhalte.** Das Narrativ speichert einen Hash der
   Eingaben, aus denen es entworfen wurde; ändern sich danach das Modell oder
   die Annahmen, kennzeichnet die Benutzeroberfläche das Narrativ als
   veraltet, bis es neu entworfen wird (und Änderungen an den
   FAIR-Schätzungen löschen es vollständig).
5. **Datenschutz durch Architektur.** Mit dem eigenen Schlüssel des Benutzers
   gehen KI-Aufrufe direkt vom Browser an den vom Benutzer gewählten Anbieter
   — kein Proxy, kein Mittelsmann, keine Protokollierungsschicht. Vollständig
   lokale Optionen (WebLLM über WebGPU, in Chrome integrierte KI, lokales
   Ollama) sind gleichwertig unterstützt und halten alle Inhalte auf dem
   Gerät. Auf der gehosteten Website gibt es eine Ausnahme, die ausdrücklich
   gewählt werden muss: Die kostenlose, schlüssellose Option Cloudflare Workers
   AI sendet den Prompt über den eigenen Server der Website an Cloudflare.
   Dieser Server behält keine Kopie des Prompts oder der Antwort und
   protokolliert keines von beiden. Die App bittet den Benutzer, dies vor der
   ersten Verwendung der Option zu bestätigen, und der Betreiber der Website
   kann die Option für Besucher aus Europa abschalten. Kein Prompt, an keinen
   Anbieter, enthält den Namen des Risikoverantwortlichen. Siehe
   `DATA-PRIVACY.md`.
6. **Keine stille Umleitung.** Ein vom Benutzer gewählter Anbieter wird
   verwendet, oder der Aufruf schlägt fehl; die App weicht nie auf einen
   anderen aus, sodass ein Prompt nicht an einen Ort gelangen kann, den der
   Benutzer nicht gewählt hat. Bei „Auto“ verwendet die App den ersten
   Anbieter, den der Benutzer eingerichtet hat, und wählt nie die kostenlose
   Cloudflare-Option.
7. **Prüfbarkeit.** Jede KI-Generierung schreibt ein `AuditEvent` (Kategorie
   `ai`) mit dem Namen des Anbieters, sodass ein Prüfer rekonstruieren kann,
   was KI-gestützt war.

## Wofür KI verwendet wird

| Funktion | Gesendete Eingaben | Umgang mit der Ausgabe |
|---|---|---|
| Entwurf des Management-Narrativs | Scoping-Text des Szenarios + berechnete Zahlen | Mit Herkunftsangaben + Eingaben-Hash gespeichert; mit Offenlegung dargestellt; dem Berichtsexport unter einer ausdrücklichen Offenlegungsüberschrift angefügt |
| Annahmen-Vorschläge | Scoping-Text des Szenarios + bestehende Annahmen + abgerufene ähnliche Beispielszenarien (mit der App ausgelieferte Referenzinhalte) | Zwischengelagert; jeder Vorschlag erfordert die ausdrückliche Bestätigung des Benutzers |
| Maßnahmen-Vorschläge | Scoping-Text des Szenarios + berechnete Basiszahlen + Namen bestehender Maßnahmen + abgerufene Einträge des Kontrollkatalogs (mit der App ausgelieferte Referenzinhalte) | Zwischengelagert; das Annehmen eines Vorschlags öffnet ihn vorausgefüllt im Maßnahmenformular, damit der Analyst ihn prüft, anpasst und ausdrücklich speichert (im Prüfprotokoll erfasst); die Maßnahmenökonomie wird stets deterministisch aus dem Gespeicherten neu berechnet |
| Verbindungstest (Einstellungen) | Ein fester Testsatz; kein Szenarioinhalt | Zeigt an, ob der Anbieter geantwortet hat; nichts wird gespeichert |

Vorschlags-Prompts werden durch den Abruf von Referenzinhalten gestützt, die
**mit der App ausgeliefert** werden (Beispielszenarien und ein kuratierter
Kontrollkatalog mit typischen Wirksamkeitsbereichen — Planungsheuristiken,
keine Messwerte). Der Abruf ist ein deterministischer lexikalischer Abgleich im
Browser: Es wird kein externer Wissensdienst aufgerufen, nichts Zusätzliches
verlässt das Gerät, und abgerufener Text erreicht das Modell nur innerhalb
desselben vom Benutzer ausgelösten Prompts. Diese Stützung ändert nichts an
den obigen Regeln — vorgeschlagene Zahlen bleiben Entwürfe, bis ein Mensch sie
prüft und speichert.

## Wofür KI **nicht** verwendet wird

- Schätzen oder Verändern der fünf FAIR-Faktoren
- Jegliche Berechnung, Simulation oder jeglicher Vergleich
- Alles Automatische oder Zeitgesteuerte — jeder KI-Aufruf ist ein Klick des
  Benutzers

## KI-Assistenten, die die Workbench nutzen (MCP)

Die Workbench bietet ihre Berechnungen auch als Tools an, die ein externer
KI-Assistent aufrufen kann: einen entfernten MCP-Server auf der gehosteten
Website und experimentelle WebMCP-Tools im Browser. Das ist Grundsatz 1 von der
anderen Seite betrachtet. Der Assistent liefert die Eingaben und erhält Zahlen,
die von denselben deterministischen Funktionen berechnet werden, die auch die
App verwendet; er muss also nie selbst eine Zahl schätzen.

- Die entfernten Tools sind reine Berechnungen. Sie können nichts lesen oder
  ändern, was der Benutzer gespeichert hat.
- Die Tools im Browser können außerdem die Szenarien des geöffneten Projekts
  auflisten und zwischen den Schritten wechseln. Sie können weder eine
  Schätzung ändern noch etwas speichern.
- Keines von beiden wird verwendet, solange der Benutzer nicht einen
  Assistenten verbindet oder die Tools im Browser einschaltet.

## Restrisiken, die der Benutzer akzeptiert

- **Modellfehler**: Narrative können die berechneten Ergebnisse falsch
  darstellen; das Hinweisbanner weist darauf hin, und die Zahlen in den
  Berichtstabellen bleiben maßgeblich. Dasselbe gilt für das, was ein
  verbundener Assistent über die von den Tools gelieferten Zahlen sagt.
- **Offenlegung gegenüber dem Anbieter**: Die Nutzung eines Cloud-Anbieters
  sendet Szenariotext an diesen Anbieter im Rahmen der eigenen Vereinbarung
  des Benutzers mit ihm. Bei der kostenlosen Cloudflare-Option gibt es keine
  solche Vereinbarung: Der Text läuft über den Server der gehosteten Website
  zu Cloudflare, unter dem Konto des Betreibers der Website. Für regulierte,
  vertrauliche oder personenbezogene Inhalte sollten die Optionen auf dem
  Gerät verwendet werden.
- **Geteilter kostenloser Dienst**: Die kostenlose Option hat ein
  Tageskontingent, das sich alle Besucher teilen, und kann ausgelastet oder
  aufgebraucht sein. Kein Teil der Analyse hängt davon ab.
