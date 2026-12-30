# Thermal · Flight Review

A client-side flight-day analyzer for hang gliding and paragliding IGC tracklogs. Load several `.igc` files or a `.zip` archive to compare flight phases, shared thermals, and pilot rankings. Tracks are parsed and analyzed locally in your browser; the app does not upload flight data.

## Run locally

```sh
npm install
npm run dev
```

Drop one or more IGC files or ZIP archives onto the dashboard, or use **Add flights**. ZIP archives are searched for `.igc` files. The analysis settings recalculate phase metrics and thermal attribution immediately. Select a pilot for a flight barogram, or select a thermal to inspect its participants and open the 3D replay.

## Analysis

The IGC parser reads pilot/date headers and B records, prefers non-zero pressure altitude, falls back to GPS altitude, derives speed/course/turn/climb rates using the recorded time intervals, and trims stationary periods. Thermal phases, climb and centering metrics, spatial/time clusters, charger windows, and pimp-to-charger counts are calculated in `src/engine/`.

The map uses tracklog coordinates directly and does not load third-party tiles. The 3D view replays track points at the selected speed. All analysis is performed locally.

## Checks

```sh
npm test
npm run lint
npm run build
```

## GitHub Pages

The Vite build uses a relative asset base for static hosting. The workflow in `.github/workflows/deploy.yml` builds and publishes the `dist/` directory to GitHub Pages on pushes to `main` and supports manual runs.
