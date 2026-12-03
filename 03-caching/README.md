# Caching

Ein Shop liest Produkte aus Postgres. Ein Redis-Cache davor fängt den Ansturm beim Sale-Start ab.

```
Client -> App -> Redis (Cache) -> Postgres
```

## Starten

```powershell
docker compose up --build
```

Ausprobieren:

```powershell
curl.exe -i http://localhost:3000/products/1
curl.exe -i -X PUT -d '{\"priceCents\":499}' http://localhost:3000/products/1
curl.exe http://localhost:3000/stats
```

Lastprobe mit 5.000 Anfragen, 90 % davon auf 20 Produkte:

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
| `GET /products/:id` | Produkt, `X-Cache: HIT` oder `MISS` |
| `PUT /products/:id` mit `{"priceCents": 499}` | neuer Preis, Cache-Eintrag wird gelöscht |
| `GET /stats` | Treffer, Fehlgriffe, Datenbankabfragen |

## Entscheidungen

- **Cache-Aside:** Die App liest zuerst Redis. Bei einem Fehlgriff liest sie Postgres und legt das Ergebnis ab.
- **Rein:** nur, was gelesen wird. Nicht vorgeladen, damit der Speicher den gefragten Produkten gehört.
- **Bleiben:** 60 s plus bis zu 10 % Zufall. So laufen Einträge, die zur selben Zeit kamen, nicht gemeinsam ab.
- **Raus:**
  - nach Ablauf der Zeit,
  - bei Preisänderung sofort (erst Datenbank schreiben, dann Eintrag löschen),
  - bei vollem Speicher (64 MB) das am längsten ungenutzte Produkt (`allkeys-lru`).
- **Nicht vorhandene Produkte:** werden 5 s gemerkt, damit Anfragen auf erfundene IDs nicht jedes Mal die Datenbank treffen.
- **Ansturm auf einen kalten Schlüssel:** gleichzeitige Anfragen teilen sich eine Datenbankabfrage.
- **Schreiben während eines Ladevorgangs:** Ein Wert, der vor der Preisänderung gelesen wurde, kommt nicht in den Cache.
- **Redis weg oder langsamer als 50 ms:** Die App liest direkt aus Postgres. Langsamer, aber erreichbar.
- **Browser:** darf ein Produkt 5 s behalten. Ein neuer Preis ist also nach spätestens 5 s überall sichtbar.

## Grenzen

- Ansturm und Schreibschutz wirken je App-Prozess. Mehrere App-Instanzen lesen bei einem kalten Schlüssel je einmal. Eine Preisänderung über die eine kann bei der anderen einen alten Wert für höchstens eine Cache-Lebensdauer zurücklassen.
- Die Zugangsdaten für Postgres sind nur für lokale Versuche.

## Einstellungen

`CACHE_TTL_SECONDS` (60), `MISS_TTL_SECONDS` (5). Für `npm start` zusätzlich `PORT` (3000), `HOST` (127.0.0.1), `DATABASE_URL`, `REDIS_URL`.
