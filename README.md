# Thermal · Flight Review

A client-side flight-day analyzer for hang gliding and paragliding IGC tracklogs. Load several `.igc` files or a `.zip` archive to compare flight phases, shared thermals, and pilot rankings. Tracks are parsed and analyzed locally in your browser; the app does not upload flight data.

## Run locally

```sh
npm install
npm run dev
```

Drop one or more IGC files or ZIP archives onto the dashboard, or use **Add flights**. ZIP archives are searched for `.igc` files. The analysis settings recalculate phase metrics and thermal attribution immediately. Select a pilot for a flight barogram, or select a thermal to inspect its participants and open the 3D replay.

## Analysis

The IGC parser reads the pilot name and date from the headers, uses the `.igc` filename as the pilot name when the pilot header is missing or blank, and parses B records. It prefers non-zero pressure altitude, falls back to GPS altitude, derives speed/course/turn/climb rates from recorded intervals, and trims stationary periods. The in-app **Metric guide** explains flight phases, average climb, centering, thermal clustering, and finder/pimp counts. In brief, average climb is time-weighted over detected thermal intervals, while centering is a 0–100 score for the consistency of rolling climb rate; weak-lift time is descriptive, not a judgment that time was wasted.

The zoomable 2D map places thermal clusters using tracklog coordinates on OpenStreetMap tiles; it requires an internet connection but no API key. Map tiles are provided by OpenStreetMap contributors and attributed in the app. Flight files and analysis remain in your browser. The 3D view replays track points at the selected speed.

## Checks

```sh
npm test
npm run lint
npm run build
```

## GitHub Pages

The Vite build uses a relative asset base for static hosting. The workflow in `.github/workflows/deploy.yml` builds and publishes the `dist/` directory to GitHub Pages on pushes to `main` and supports manual runs.
