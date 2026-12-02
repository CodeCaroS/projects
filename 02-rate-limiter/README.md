# Rate Limiter

Begrenzt Anfragen pro API-Key, ohne andere Keys zu bremsen. Node.js ab Version 24, keine Abhängigkeiten.

## Starten

```powershell
npm start
```

Ausprobieren: 15 Anfragen schnell hintereinander, nach etwa 10 kommt `429`.

```powershell
1..15 | ForEach-Object { curl.exe -s -o NUL -w "%{http_code} " -H "x-api-key: demo-scraper" http://localhost:3000/api/data }
```

Tests: `npm test`

## API

`GET /api/data` mit Header `x-api-key`.

| Status | Bedeutung |
| --- | --- |
| `200` | erlaubt |
| `401` | Key fehlt oder ist unbekannt |
| `429` | Limit erreicht, `Retry-After` nennt die Wartezeit in Sekunden |

Bei gültigem Key nennen `X-RateLimit-Limit` und `X-RateLimit-Remaining` die Grenze und den Rest.

## Entscheidungen

- **Token Bucket:** erlaubt kurze Bursts und begrenzt die Dauerrate. Pro Key reichen zwei Zahlen.
- **Erst Key prüfen, dann zählen:** erfundene Keys bekommen keinen eigenen Eimer und füllen den Speicher nicht.
- **Abgelehnte Anfragen kosten nichts:** nach `Retry-After` ist der Key wieder frei.
- **Monotone Uhr:** eine Umstellung der Systemzeit verändert das Limit nicht.
- **Zähler im Arbeitsspeicher:** genügt für einen Prozess. Mehrere Server brauchen einen gemeinsamen Speicher, etwa Redis, mit atomarer Prüfung.

## Einstellungen

Umgebungsvariablen: `PORT` (3000), `HOST` (127.0.0.1), `API_KEYS` (kommagetrennt), `CAPACITY` (10), `REFILL_PER_SECOND` (5).

Die voreingestellten Keys sind öffentlich und nur für lokale Versuche. Anfragen ohne gültigen Key werden abgelehnt, aber nicht begrenzt.
