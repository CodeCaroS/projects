# URL-Shortener: Launch-Tag

Projekt 1, gebaut für den Ansturm: Ein Launch-Post schickt alle gleichzeitig auf wenige Links. Annahme aus der Aufgabe: zur Spitze 13.650 Weiterleitungen und 350 neue Links pro Sekunde, jeder Klick wird gezählt.

```
Nutzer -> nginx (Load Balancer) -> App (3x) -> Redis (Cache) -> Postgres
```

## Starten

```powershell
docker compose up --build
```

Lastprobe: 20.000 Klicks mit 200 gleichzeitigen Verbindungen, danach Vergleich mit dem Zähler.

```powershell
npm run load
```

## Tests

```powershell
docker compose --profile test run --rm --build test
```

Ohne Docker: `npm test`. Der Test gegen echtes Postgres und Redis wird dann übersprungen.

## API

| Anfrage | Ergebnis |
| --- | --- |
| `POST /api/links` mit `{"url": "..."}` | `201` mit `code` und `shortUrl` |
| `GET /:code` | `302` zum Ziel, zählt den Klick |
| `GET /api/links/:code` | Klicks, inklusive der noch nicht geschriebenen |
| `GET /stats` | Weiterleitungen, Cache-Treffer, Datenbank-Lookups, offene Klicks (je Instanz) |

## Entscheidungen

- **302 mit `no-store`:** Jeder Klick kommt zurück und wird gezählt. Eine 301 würde der Browser behalten.
- **Mehrere App-Instanzen:** Die App hält keinen Zustand, den eine andere bräuchte. `APPS` legt die Anzahl fest (3).
- **Lesen über Redis:** Links ändern sich nie. Redis hält sie einen Tag, unbekannte Codes 30 s. Gleichzeitige Fehlgriffe auf denselben Code teilen sich eine Datenbankabfrage pro Instanz.
- **Klicks bündeln:** Jede Instanz zählt im Speicher und schreibt einmal pro Sekunde alle Klicks in einer Anweisung. Bei 13.650 Klicks pro Sekunde sind das 3 Schreibvorgänge pro Sekunde statt 13.650.
- **Nichts verlieren, nichts doppelt:** Scheitert das Schreiben, bleibt der Stapel im Speicher und wird mit derselben ID erneut gesendet. Postgres bucht jede ID nur einmal, auch wenn ein abgebrochener Versuch doch angekommen war. Beim Herunterfahren schreibt die App zuerst alle offenen Klicks.
- **Zeitlimits:** Datenbankabfragen geben nach 2 s auf, Verbindungsaufbau nach 1 s. Ein eingefrorenes Postgres blockiert so weder Weiterleitungen noch das Herunterfahren.
- **Redis weg oder langsamer als 50 ms:** Weiterleitungen lesen direkt aus Postgres. Langsamer, aber erreichbar.

## Grenzen

- Stürzt eine Instanz ab, ohne herunterzufahren, verliert sie bis zu 1 s Klicks. Wer keinen einzigen verlieren darf, zählt in Redis oder einem Log statt im Speicher.
- Keine Anmeldung und kein Rate-Limit für neue Links. Vor dem Betrieb ergänzen, siehe Projekt 2.
- Zugangsdaten für Postgres nur für lokale Versuche.

## Einstellungen

`APPS` (3), `FLUSH_MS` (1000), `BASE_URL`. Für `npm start` zusätzlich `PORT` (3000), `HOST` (127.0.0.1), `DATABASE_URL`, `REDIS_URL`.
