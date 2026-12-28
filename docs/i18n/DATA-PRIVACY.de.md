# Datenschutz

> Übersetzung des englischen Originals (`DATA-PRIVACY.md`); die englische Fassung ist maßgeblich.

Die QCR Workbench ist so konzipiert, dass **Ihre Risikodaten Ihr Gerät nicht
verlassen können, ohne dass Sie selbst eine Aktion ausführen**. Dieses Dokument
ist die vollständige Bestandsaufnahme, wo Daten liegen und über welche Wege sie
übertragen werden können.

Es beschreibt die App, wie sie unter qcr-workbench.org gehostet wird. Eine
anderswo gehostete Kopie funktioniert in Ihrem Browser genauso; was deren Host
aufzeichnet, liegt jedoch bei diesem Host.

## Wo Daten liegen

| Daten | Speicherort | Schutz |
|---|---|---|
| Projekte, Szenarien, Schätzungen, Maßnahmen, Snapshots, Prüfprotokoll | IndexedDB des Browsers | AES-GCM-256, Schlüssel aus Ihrer Passphrase abgeleitet (PBKDF2-SHA-256, 600.000 Iterationen, zufälliges Salt). Mit früheren Versionen angelegte Speicher verwenden 250.000 Iterationen und lassen sich weiterhin öffnen. |
| App-Einstellungen einschließlich KI-API-Schlüssel und Ihrer Sprache | Derselbe verschlüsselte Speicher (`AppSettings`-Datensatz) | Dieselbe Verschlüsselung; niemals in localStorage oder im Klartext |
| Speicher-Registry (Arbeitsbereichsnamen, optionale Passphrase-Hinweise, zuletzt geöffneter Speicher) | localStorage | Nicht verschlüsselt. Enthält **keine** Passphrasen und **keine** Risikodaten. Wer dieses Browserprofil benutzen kann, kann einen Hinweis lesen; schreiben Sie daher nie die Passphrase selbst hinein. |
| Theme, Minuten bis zur automatischen Sperre, Fortschritt im Tutorial, Merker „Willkommen angezeigt“, Zeitpunkt der letzten Sicherung, Schalter für die Assistenten-Tools im Browser | localStorage | Nicht geheim |
| Optionale E-Mail für den Sperrbildschirm | localStorage | Wird **nur** geschrieben, wenn Sie „auf dem Sperrbildschirm anzeigen“ aktivieren; wird beim Deaktivieren gelöscht |
| Gewählter Sicherungsordner | Eine separate kleine IndexedDB-Datenbank | Nicht verschlüsselt. Ein Verweis auf den von Ihnen gewählten Ordner, damit die nächste Sicherung am selben Ort landet. |
| Die Dateien der App selbst sowie die Modelldateien für KI auf dem Gerät | Browser-Cache | Nicht geheim. Keine Risikodaten. Damit funktioniert die App offline. |

Der abgeleitete Verschlüsselungsschlüssel existiert nur im Arbeitsspeicher,
solange der Tresor entsperrt ist. Das Sperren des Tresors (manuell oder über
die automatische Sperre) verwirft ihn. **Eine vergessene Passphrase ist nicht
wiederherstellbar** — es gibt kein Zurücksetzen, keine Wiederherstellungs-E-Mail
und keinen Anbieter, der helfen könnte. Exportieren Sie Sicherungen.

## Jeder Netzwerkpfad, vollständig aufgezählt

Zwei Arten von Anfragen geschehen ohne Klick, und keine davon enthält etwas
über Ihre Arbeit: das Abrufen der Dateien der App selbst und (in manchen
Browsern) ein Netzwerkfehlerbericht. Alles Weitere geschieht nur, wenn Sie es
auslösen.

### Beim Öffnen der App

- **Die Dateien der App.** Ihr Browser lädt die App von der Website, behält
  eine Kopie, damit sie offline funktioniert, und prüft beim Öffnen, ob es dort
  eine neuere Version gibt. Wie bei jeder Website sieht der Host Ihre
  Netzwerkadresse und Ihren Browsertyp, während er antwortet.
- **Was die gehostete Website aufzeichnet.** qcr-workbench.org läuft bei
  Cloudflare. Die Website setzt keine Cookies, lädt keine Analytik und keine
  Skripte Dritter, und ihr Protokoll pro Anfrage ist abgeschaltet; sie führt
  also keine Aufzeichnung über Ihren Besuch. Das Netzwerk von Cloudflare
  verarbeitet dennoch jede Anfrage, wie es jeder Host tun muss.
- **Netzwerkfehlerberichte.** Kann Ihr Browser die Website nicht erreichen,
  sendet er möglicherweise automatisch einen Bericht an Cloudflare: die Adresse
  der Seite und die Art des Fehlers. Das ist eine Funktion von Cloudflare
  (Network Error Logging), nichts, was die App tut. Cloudflare gibt an, Ihre
  Adresse nicht zu speichern und die Berichte nicht weiterzugeben.

### KI-Aufrufe (optional)

KI ist ausgeschaltet, bis Sie sie einrichten. Wenn Sie eine KI-Aktion
anklicken, sendet die App einen einzigen Prompt an den einen Anbieter, den Sie
gewählt haben. Sie wechselt nie von sich aus zu einem anderen Anbieter.

Der Prompt enthält Szenariotext und bereits berechnete Zahlen: Name,
Beschreibung, Asset, Bedrohung, Auswirkung und Verantwortlichen des Szenarios;
seine Annahmen; die berechneten Ergebnisse (erwarteter Verlust,
Simulationsstatistiken, Maßnahmenökonomie); und die Namen seiner Maßnahmen. Er
enthält nie Ihre Passphrase, Ihre API-Schlüssel, Ihr Prüfprotokoll oder
irgendetwas aus anderen Szenarien.

| Gewählter Anbieter | Wohin der Prompt geht |
|---|---|
| Auf dem Gerät: das integrierte WebLLM-Modell oder die in Chrome integrierte KI | Nirgendwohin. Das Modell läuft in Ihrem Browser. |
| Lokales Ollama | An die von Ihnen eingetragene Adresse, normalerweise Ihr eigener Rechner |
| Ihr eigener Schlüssel: Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | **Direkt von Ihrem Browser an diesen Anbieter**, authentifiziert mit Ihrem Schlüssel. Der Server dieser Website ist nicht beteiligt. |
| Cloudflare Workers AI (kostenlos, ohne Schlüssel; nur auf der gehosteten Website) | An den Server dieser Website, der ihn an den KI-Dienst von Cloudflare weitergibt und die Antwort zurückliefert |

**Die kostenlose Cloudflare-Option ist der einzige KI-Pfad, der über den Server
dieser Website läuft.** Sie wird nur verwendet, wenn Sie sie als aktiven
Anbieter auswählen, niemals automatisch. Bei jeder Anfrage tut der Server
Folgendes:

- Er gibt den Prompt an das Modell weiter (Llama 3.3 70B von Meta, betrieben
  von Cloudflare) und liefert die Antwort zurück.
- Er behält keine Kopie des Prompts oder der Antwort und schreibt keines von
  beiden in ein Protokoll.
- Er erhöht einen Tageszähler der Anfragen um eins; dieser besteht aus einem
  Datum und einer Zahl und enthält nichts darüber, wer gefragt hat oder was
  gefragt wurde.
- Er verwendet Ihre Netzwerkadresse für einen Zähler, der etwa eine Minute
  besteht, um Anfragespitzen zu begrenzen. Die Adresse wird nicht gespeichert.

Cloudflare gibt an, diese Inhalte nicht zum Training von KI-Modellen zu
verwenden und Prompts oder Antworten nicht aufzubewahren, sobald eine Anfrage
beantwortet ist (siehe die Datenschutzseite zu Workers AI,
developers.cloudflare.com/workers-ai/platform/privacy). Für diese Option haben
Sie keine eigene Vereinbarung mit Cloudflare; **verwenden Sie sie daher nicht
für vertrauliche, regulierte oder personenbezogene Informationen**. Nutzen Sie
dafür eine Option auf dem Gerät oder Ihren eigenen Anbieter.

### Modell-Downloads auf das Gerät (optional)

- **Integriertes WebLLM-Modell**: Seine Dateien werden einmalig von Hugging
  Face und GitHub heruntergeladen, und der Browser speichert sie im Cache.
- **In Chrome integrierte KI**: Chrome lädt sein eigenes Modell von Google
  herunter.

Das sind Downloads auf Ihr Gerät. Über Ihre Szenarien wird dabei nichts
gesendet.

### KI-Assistenten, die Sie verbinden (optional)

Keines von beiden wird verwendet, solange Sie es nicht einrichten; der
MCP-Leitfaden unter Hilfe erklärt, wie das geht.

- **Entfernte Tools** (`/mcp`, nur auf der gehosteten Website): Ein von Ihnen
  verbundener Assistent sendet die Zahlen, die Sie ihm geben, an den Server
  dieser Website, der rechnet und antwortet. Der Server kann Ihren Tresor nicht
  lesen, speichert nichts und protokolliert nichts davon. Auf die Adresse des
  Aufrufers wendet er dieselbe kurzlebige Begrenzung von Anfragespitzen an. Was
  der Assistent aufbewahrt, liegt beim Assistenten.
- **Tools im Browser** (WebMCP, experimentell): Der KI-Agent Ihres eigenen
  Browsers kann dieselben Berechnungen auf der Seite ausführen, die Szenarien
  des geöffneten Projekts auflisten (Name, Verantwortlicher und erwarteter
  Verlust) und zwischen den Schritten wechseln. Die App sendet dies
  nirgendwohin, der Agent kann das Gelesene aber an seinen eigenen KI-Dienst
  weitergeben.

### Links, die Sie anklicken

Die Hilfe und der Sperrbildschirm enthalten gewöhnliche Links: das FAIR
Institute, GitHub, Ko-fi, ORCID und eine Support-E-Mail-Adresse. „Problem
melden“ öffnet in Ihrem eigenen E-Mail-Programm einen Entwurf mit Ihrer
Beschreibung, der App-Version, Ihrer Sprache und Ihrem Browsertyp. Sie senden
ihn selbst ab.

### Sonst nichts

Die App hat keine Telemetrie, keine Analytik, keine Werbung und keine eigenen
Fehlerberichte. Die UI-Schriftarten (Inter, Source Serif 4) sind im Bundle
**selbst gehostet**; die Seite stellt also keine Anfrage an Google Fonts oder
einen anderen Dritten.

## Sicherungen und Exporte

Sicherungen und Exporte sind Dateien, die dort geschrieben werden, wo Sie es
auf Ihrem eigenen Gerät festlegen. Die App lädt sie nirgendwohin hoch.

- **Verschlüsselte Sicherung** (empfohlen): eine JSON-Datei, verschlüsselt mit
  einer von Ihnen gewählten Passphrase (dasselbe PBKDF2-+-AES-GCM-Verfahren).
  Sie enthält alles, auch gespeicherte API-Schlüssel. Kann bedenkenlos überall
  abgelegt werden.
- **Unverschlüsselte Sicherung** (Opt-in, mit Warnung): Klartext-JSON von
  allem, einschließlich gespeicherter API-Schlüssel. Wird nur als letzte
  Absicherung gegen eine vergessene Passphrase angeboten. Behandeln Sie sie
  wie eine Passwortdatei.
- **Bericht (.md), Prüfprotokoll (.txt/.doc), Szenario-CSV**: naturgemäß
  Klartext — genau das ist der Zweck des Exports. Geben Sie sie bewusst weiter.

## Ihre Verantwortlichkeiten

- Wählen Sie eine starke Passphrase; sie ist die gesamte Sicherheitsgrenze.
- Wenn Ihre Szenarien regulierte, vertrauliche oder personenbezogene
  Informationen enthalten, verwenden Sie KI auf dem Gerät oder verzichten Sie
  auf KI, und behandeln Sie Exporte entsprechend. Senden Sie solche Inhalte
  nicht über die kostenlose Cloudflare-Option.
- Nutzen Sie auf gemeinsam genutzten Rechnern die automatische Sperre
  (Einstellungen → Sicherheit) und sperren Sie den Tresor, wenn Sie den Platz
  verlassen.

Die sicherheitstechnischen Details (CSP, Kryptografie-Parameter, regulatorische
Einordnung) finden Sie in `SECURITY.md`.
