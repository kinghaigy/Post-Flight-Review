# Thermal · Flight Review

A client-side flight-day analyzer for hang gliding and paragliding IGC tracklogs. Load several `.igc` files or a `.zip` archive to compare flight phases, shared thermals, and pilot rankings. Tracks are parsed and analyzed locally in your browser; the app does not upload flight data.

The interface uses dark navy surfaces with bold pink actions, gold highlights, and sky-blue accents. Phase charts use sky blue for gliding, gold for searching, pink for steady climbing, and violet for weak lift; the chart legends show the same key.

## Run locally

```sh
npm install
npm run dev
```

Drop one or more IGC files or ZIP archives onto the dashboard, or use **Add flights**. ZIP archives are searched for `.igc` files. Adjust analysis settings, then click **Recalculate statistics** to apply them to phase metrics, thermal attribution, and distributions. Until then, statistics (including newly loaded flights) use the previously applied settings. Select a pilot for a flight barogram, or select a thermal to inspect its participants and open the 3D replay.

On the first page, choose a metric to see its histogram across pilots and sort the pilot list by that metric. **Ascending** and **Descending** control the sort direction. Click a pilot name to highlight their exact value on the distribution; the adjacent arrow opens their barogram. Each pilot contributes one value, combining their loaded flights. Phase percentages are weighted by flight time, and climb and centering summaries are weighted by thermal duration.

On desktop, the sidebar scrolls independently when analysis settings exceed the window height; scrolling over it does not scroll the main page.

## Analysis
The IGC parser reads the pilot name and date from the headers, uses the `.igc` filename as the pilot name when the pilot header is missing or blank, and parses B records. It prefers non-zero pressure altitude, falls back to GPS altitude, derives speed/course/turn/climb rates from recorded intervals, and trims stationary periods. The in-app **Metric guide** explains flight phases, average climb, centering, thermal grouping, and finder/pimp counts. In brief, average climb is time-weighted over detected thermal intervals, while centering is a 0–100 score for the consistency of rolling climb rate; weak-lift time is descriptive, not a judgment that time was wasted.

## Thermal finders and pimps

After every fix is classified, each steady climb is processed in time order. A pilot starting to climb joins an existing thermal if a pilot was climbing, or in weak lift on top, within the **thermal radius** and **height band** during the preceding **thermal search time** (default 20 s); otherwise they start a new thermal. The height band is a share of the joining pilot's highest-to-lowest flight height, centred on their height (default 50%, or ±25%). Weak lift includes circling on top with little sink before gliding off. This chain of pilots is one thermal, even as it drifts, and each pilot counts once in it. The first pilot, plus anyone starting within the **finder window**, found it; everyone later pimped it.

The **Pimp leaderboard** ranks late joiners. Click a name to see that pilot's 2D track, coloured by phase, with a marker where they joined each thermal. Click a marker to see who found the thermal and who joined afterwards, in order.

The zoomable 2D map places thermals using tracklog coordinates on OpenStreetMap tiles; it requires an internet connection but no API key. Map tiles are provided by OpenStreetMap contributors and attributed in the app. Flight files and analysis remain in your browser. The 3D view replays track points at the selected speed.

## Checks

```sh
npm test
npm run lint
npm run build
```

## GitHub Pages

The Vite build uses a relative asset base for static hosting. The workflow in `.github/workflows/deploy.yml` builds and publishes the `dist/` directory to GitHub Pages on pushes to `main` and supports manual runs.
