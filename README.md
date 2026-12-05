# Projects

[![CI](https://github.com/CodeCaroS/projects/actions/workflows/ci.yml/badge.svg)](https://github.com/CodeCaroS/projects/actions/workflows/ci.yml)

Eigene Umsetzungen zu den Themen des [DevMaxx-Adventskalenders](https://www.devmaxx.dev/advent).
Hier liegt nur eigener Code, keine Quizfragen oder Antworten.

| Nr. | Projekt | Worum es geht | Bausteine |
| --- | --- | --- | --- |
| 1 | [URL-Shortener](01-url-shortener) | Kurzlinks mit Klickzähler | Node.js, keine Abhängigkeiten |
| 2 | [Rate Limiter](02-rate-limiter) | Anfragen pro API-Key begrenzen, über mehrere Gateways | nginx, Redis |
| 3 | [Caching](03-caching) | Produkt-Cache gegen den Ansturm beim Sale-Start | Redis, Postgres |
| 4 | [Pastebin](04-pastebin) | Text teilen, Ablauf nach einem Jahr, Löschen durch Ersteller | Postgres, Object Storage, CDN (nginx) |
| 5 | [URL-Shortener: Launch-Tag](05-url-shortener-launch) | Projekt 1, skaliert für tausende Weiterleitungen pro Sekunde | nginx, Redis, Postgres |

## Voraussetzungen

- Docker mit Compose
- Node.js ab Version 24 (nur für Tests ohne Docker; TypeScript läuft direkt, ohne Build-Schritt)

## Starten

Jedes Projekt startet in seinem Ordner:

```
docker compose up --build
```

## Testen

Unit-Tests, ohne externe Dienste:

```
npm install
npm test
```

Integrationstests gegen echte Dienste (Projekte 2 bis 5):

```
docker compose --profile test run --rm --build test
```

Beides läuft bei jedem Push und Pull Request in [GitHub Actions](.github/workflows/ci.yml).
