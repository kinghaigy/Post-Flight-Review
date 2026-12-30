import JSZip from 'jszip'
import MetricDistribution from './components/MetricDistribution'
import { type DistributionMetric } from './engine/distribution'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent, type WheelEvent } from 'react'
import { analyzeFlight } from './engine/analyze'
import { clusterThermals, rankPilots, type ThermalCluster } from './engine/cluster'
import { parseIgc } from './engine/igc'
import {
  defaultSettings,
  phaseColors,
  phaseLabels,
  type AnalysisSettings,
  type Fix,
  type Flight,
  type FlightAnalysis,
  type FlightPhase,
} from './engine/types'

const PilotModal = lazy(() => import('./components/PilotModal'))
const ReplayModal = lazy(() => import('./components/ReplayModal'))

type Tab = 'overview' | 'chargers' | 'pimps' | 'thermals'
type PilotSummary = {
  pilot: string
  percentages: Record<FlightPhase, number>
  averageClimb: number
  centeringScore: number
  duration: number
  flights: FlightAnalysis[]
}
type SortKey = 'pilot' | DistributionMetric

const phaseOrder: FlightPhase[] = ['gliding', 'searching', 'climbing', 'topping']
const pilotColors = ['#ffd166', '#ff4fa0', '#67c9ff', '#b89aff', '#5ce0d0', '#ff7f91', '#ff86bf']
const tabs: Array<{ id: Tab; label: string; number: string }> = [
  { id: 'overview', label: 'Flight rankings', number: '01' },
  { id: 'chargers', label: 'Thermal finders', number: '02' },
  { id: 'pimps', label: 'Pimp leaderboard', number: '03' },
  { id: 'thermals', label: 'Thermal map', number: '04' },
]
const mapWidth = 840
const mapHeight = 400
const tileSize = 256
const maxMercatorLatitude = 85.05112878

function projectMapPoint(latitude: number, longitude: number, zoom: number) {
  const worldSize = tileSize * 2 ** zoom
  const lat = Math.max(-maxMercatorLatitude, Math.min(maxMercatorLatitude, latitude)) * Math.PI / 180
  return {
    x: (longitude + 180) / 360 * worldSize,
    y: (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * worldSize,
  }
}

function unprojectMapPoint(x: number, y: number, zoom: number) {
  const worldSize = tileSize * 2 ** zoom
  return {
    longitude: x / worldSize * 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / worldSize))) * 180 / Math.PI,
  }
}

function initialMapView(points: Array<{ latitude: number; longitude: number }>) {
  const projected = points.map((point) => projectMapPoint(point.latitude, point.longitude, 0))
  const xs = projected.map((point) => point.x)
  const ys = projected.map((point) => point.y)
  const longitudeSpan = Math.max(...xs) - Math.min(...xs)
  const latitudeSpan = Math.max(...ys) - Math.min(...ys)
  const { latitude, longitude } = unprojectMapPoint((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, 0)
  const fitWidth = longitudeSpan ? (mapWidth - 100) / longitudeSpan : Number.POSITIVE_INFINITY
  const fitHeight = latitudeSpan ? (mapHeight - 100) / latitudeSpan : Number.POSITIVE_INFINITY
  const zoom = Math.max(2, Math.min(18, Math.floor(Math.log2(Math.min(fitWidth, fitHeight)))))
  return { latitude, longitude, zoom }
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  return [Math.floor(safe / 3600), Math.floor((safe % 3600) / 60), safe % 60]
    .map((part) => String(part).padStart(2, '0')).join(':')
}

function timeOfDay(timestamp: number): string {
  return new Date(timestamp * 1000).toISOString().slice(11, 19)
}

function summarize(analyses: FlightAnalysis[]): PilotSummary[] {
  const groups = new Map<string, FlightAnalysis[]>()
  analyses.forEach((analysis) => groups.set(
    analysis.flight.pilot,
    [...(groups.get(analysis.flight.pilot) ?? []), analysis],
  ))
  return [...groups.entries()].map(([pilot, flights]) => {
    const duration = flights.reduce((sum, flight) => sum + flight.duration, 0)
    const percentages = Object.fromEntries(phaseOrder.map((phase) => [
      phase,
      duration ? flights.reduce((sum, flight) => sum + flight.durations[phase], 0) / duration * 100 : 0,
    ])) as Record<FlightPhase, number>
    const thermalSeconds = flights.reduce((sum, flight) =>
      sum + flight.thermals.reduce((thermalSum, thermal) => thermalSum + thermal.end - thermal.start, 0), 0)
    return {
      pilot,
      percentages,
      averageClimb: thermalSeconds
        ? flights.reduce((sum, flight) => sum + flight.averageClimb * flight.thermals.reduce(
          (thermalSum, thermal) => thermalSum + thermal.end - thermal.start, 0,
        ), 0) / thermalSeconds
        : 0,
      centeringScore: thermalSeconds
        ? flights.reduce((sum, flight) => sum + flight.centeringScore * flight.thermals.reduce(
          (thermalSum, thermal) => thermalSum + thermal.end - thermal.start, 0,
        ), 0) / thermalSeconds
        : 0,
      duration,
      flights,
    }
  })
}

async function readFiles(files: File[]): Promise<{ flights: Flight[]; failures: string[] }> {
  const loaded: Flight[] = []
  const failures: string[] = []
  for (const file of files) {
    try {
      const entries: Array<{ name: string; text: string }> = []
      if (/\.zip$/i.test(file.name)) {
        const archive = await JSZip.loadAsync(file)
        const igcEntries = Object.values(archive.files).filter((entry) =>
          !entry.dir && /\.igc$/i.test(entry.name))
        for (const entry of igcEntries) {
          entries.push({ name: entry.name.split('/').pop() || entry.name, text: await entry.async('text') })
        }
        if (igcEntries.length === 0) failures.push(`${file.name}: archive contains no .igc files`)
      } else if (/\.igc$/i.test(file.name)) {
        entries.push({ name: file.name, text: await file.text() })
      } else {
        failures.push(`${file.name}: unsupported file type`)
      }
      for (const { name, text } of entries) {
        try {
          loaded.push(parseIgc(text, name))
        } catch (error) {
          failures.push(error instanceof Error ? error.message : `${name}: could not parse flight`)
        }
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : `${file.name}: could not read file`)
    }
  }
  return { flights: loaded, failures }
}

function SettingsPanel({
  settings,
  onChange,
  onRecalculate,
  hasChanges,
}: {
  settings: AnalysisSettings
  onChange: (settings: AnalysisSettings) => void
  onRecalculate: () => void
  hasChanges: boolean
}) {
  const [open, setOpen] = useState(false)
  const controls: Array<{ key: keyof AnalysisSettings; label: string; unit: string; min: number; max: number; step: number }> = [
    { key: 'searchTriggerWindow', label: 'Search trigger window', unit: 's', min: 1, max: 30, step: 1 },
    { key: 'rollingClimbWindow', label: 'Rolling climb window', unit: 's', min: 5, max: 90, step: 1 },
    { key: 'steadyClimbThreshold', label: 'Steady climb threshold', unit: '%', min: 10, max: 90, step: 1 },
    { key: 'weakLiftThreshold', label: 'Weak lift threshold', unit: '%', min: 20, max: 100, step: 1 },
    { key: 'clusterRadius', label: 'Thermal radius', unit: 'm', min: 100, max: 2000, step: 50 },
    { key: 'thermalSearchTime', label: 'Thermal search time', unit: 's', min: 5, max: 300, step: 5 },
    { key: 'heightBand', label: 'Height band (of flight height range)', unit: '%', min: 10, max: 200, step: 5 },
    { key: 'chargerWindow', label: 'Finder window', unit: 's', min: 5, max: 90, step: 1 },
    { key: 'centeringWindow', label: 'Centering window', unit: 's', min: 3, max: 30, step: 1 },
  ]
  return (
    <section className={`settings-panel ${open ? 'is-open' : ''}`}>
      <button className="settings-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="settings-icon">⌘</span><span><strong>Analysis settings</strong><small>{hasChanges ? 'Changes not applied' : 'Adjust flight scoring'}</small></span><span className="chevron">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="settings-fields">{controls.map((control) => (
        <label className="setting-control" key={control.key}>
          <span>{control.label}<b>{settings[control.key]}{control.unit}</b></span>
          <input type="range" min={control.min} max={control.max} step={control.step} value={settings[control.key]} onChange={(event) => onChange({ ...settings, [control.key]: Number(event.target.value) })} />
        </label>
      ))}
        <button className="primary-button" type="button" disabled={!hasChanges} onClick={onRecalculate}>Recalculate statistics</button>
        <p className="settings-status" role="status">{hasChanges ? 'Statistics still use the previous settings.' : 'Settings are applied.'}</p>
      </div>}
    </section>
  )
}

function App() {
  const [flights, setFlights] = useState<Flight[]>([])
  const [settings, setSettings] = useState(defaultSettings)
  const [pendingSettings, setPendingSettings] = useState(defaultSettings)
  const [activeTab, setActiveTab] = useState<Tab>('overview')
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('climbing')
  const [sortAscending, setSortAscending] = useState(false)
  const [distributionMetric, setDistributionMetric] = useState<DistributionMetric>('climbing')
  const [highlightedPilot, setHighlightedPilot] = useState<string | null>(null)
  const [selectedPilot, setSelectedPilot] = useState<PilotSummary | null>(null)
  const [selectedCluster, setSelectedCluster] = useState<ThermalCluster | null>(null)
  const [replayCluster, setReplayCluster] = useState<ThermalCluster | null>(null)
  const [timeline, setTimeline] = useState<number | null>(null)
  const [trackedPilot, setTrackedPilot] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const hasSettingsChanges = (Object.keys(settings) as Array<keyof AnalysisSettings>)
    .some((key) => settings[key] !== pendingSettings[key])

  const analyses = useMemo(() => flights.map((flight) => analyzeFlight(flight, settings)), [flights, settings])
  const clusters = useMemo(() => clusterThermals(analyses, settings), [analyses, settings])
  const rankings = useMemo(() => rankPilots(analyses, clusters), [analyses, clusters])
  const pilots = useMemo(() => summarize(analyses), [analyses])
  const sortedPilots = useMemo(() => [...pilots].sort((a, b) => {
    const valueFor = (pilot: PilotSummary) => {
      if (sortKey === 'pilot') return pilot.pilot
      if (phaseOrder.includes(sortKey as FlightPhase)) return pilot.percentages[sortKey as FlightPhase]
      if (sortKey === 'averageClimb') return pilot.averageClimb
      if (sortKey === 'duration') return pilot.duration
      return pilot.centeringScore
    }
    const left = valueFor(a)
    const right = valueFor(b)
    const comparison = typeof left === 'string' ? left.localeCompare(right as string) : left - (right as number)
    return comparison * (sortAscending ? 1 : -1)
  }), [pilots, sortAscending, sortKey])
  const tracked = pilots.find((pilot) => pilot.pilot === trackedPilot) ?? null
  const mapClusters = tracked
    ? clusters.filter((cluster) => cluster.joins.some((join) => join.pilot === tracked.pilot))
    : clusters
  const minTime = mapClusters.length ? Math.min(...mapClusters.map((cluster) => cluster.start)) : 0
  const maxTime = mapClusters.length ? Math.max(...mapClusters.map((cluster) => cluster.end)) : 0
  const currentTime = timeline ?? maxTime
  const visibleClusters = mapClusters.filter((cluster) => cluster.start <= currentTime)

  function openTab(tab: Tab, pilot: string | null = null) {
    setActiveTab(tab)
    setTrackedPilot(pilot)
    setSelectedCluster(null)
    setTimeline(null)
  }

  async function handleFiles(files: File[]) {
    if (!files.length) return
    setBusy(true)
    setError('')
    try {
      const { flights: loaded, failures } = await readFiles(files)
      if (failures.length) setError(failures.join('\n'))
      if (loaded.length) {
        setFlights((current) => {
          const existing = new Set(current.map((flight) => `${flight.fileName}-${flight.pilot}`))
          const additions = loaded.filter((flight) => {
            const key = `${flight.fileName}-${flight.pilot}`
            if (existing.has(key)) return false
            existing.add(key)
            return true
          })
          return [...current, ...additions]
        })
        setActiveTab('overview')
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Unable to read the selected files.')
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    void handleFiles(Array.from(event.target.files ?? []))
  }
  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    void handleFiles(Array.from(event.dataTransfer.files))
  }
  function sortBy(key: SortKey) {
    if (key !== 'pilot') setDistributionMetric(key)
    if (sortKey === key) setSortAscending(!sortAscending)
    else {
      setSortKey(key)
      setSortAscending(false)
    }
  }
  function sortLabel(key: SortKey, label: string) {
    return <button className="sort-button" type="button" onClick={() => sortBy(key)}>{label}{sortKey === key ? (sortAscending ? ' ↑' : ' ↓') : ''}</button>
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); openTab('overview') }}>
          <span className="brand-mark"><span>↗</span></span><span><b>THERMAL</b><small>FLIGHT REVIEW</small></span>
        </a>
        <div className="side-caption">FLIGHT ANALYSIS</div>
        <nav className="side-nav" aria-label="Dashboard sections">
          {tabs.map((tab) => (
            <button key={tab.id} type="button" className={activeTab === tab.id ? 'nav-item active' : 'nav-item'} onClick={() => openTab(tab.id)}>
              <span className="nav-number">{tab.number}</span><span>{tab.label}</span>{activeTab === tab.id && <i />}
            </button>
          ))}
        </nav>
        <SettingsPanel settings={pendingSettings} onChange={setPendingSettings} hasChanges={hasSettingsChanges} onRecalculate={() => {
          setSettings(pendingSettings)
          setSelectedPilot(null)
          setSelectedCluster(null)
          setReplayCluster(null)
          setTimeline(null)
        }} />
        <div className="sidebar-bottom">
          <span className="local-indicator"><i /> LOCAL ANALYSIS</span>
          <p>Tracks stay in your browser.<br />No data leaves this device.</p>
          <span className="version-tag">FREE-FLIGHT · IGC</span>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div><span className="breadcrumb">FLIGHT ANALYSIS</span><span className="breadcrumb-divider">/</span><strong>{tabs.find((tab) => tab.id === activeTab)?.label}</strong></div>
          <div className="topbar-actions">
            <span className="session-state"><i />{flights.length ? `${flights.length} FLIGHT${flights.length === 1 ? '' : 'S'} LOADED` : 'READY TO ANALYZE'}</span>
            {flights.length > 0 && <button className="quiet-button" type="button" onClick={() => {
              setFlights([])
              setSelectedPilot(null)
              setSelectedCluster(null)
              setReplayCluster(null)
              setTimeline(null)
              setActiveTab('overview')
            }}>Clear flights</button>}
            <button className="upload-button" type="button" onClick={() => fileInput.current?.click()}><span>＋</span> Add flights</button>
            <input ref={fileInput} className="visually-hidden" type="file" accept=".igc,.zip" multiple onChange={onInputChange} />
          </div>
        </header>

        <div className="content-area">
          <div className="page-heading">
            <div>
              <div className="eyebrow">FREE-FLIGHT PERFORMANCE LAB</div>
              <h1>{activeTab === 'overview' ? 'Read the day.' : tabs.find((tab) => tab.id === activeTab)?.label}</h1>
              <p>{activeTab === 'overview'
                ? 'Compare the decisions and lift that shaped each flight.'
                : activeTab === 'chargers'
                  ? 'Who found the lift first, and who was there with them?'
                  : activeTab === 'pimps'
                    ? 'Who joined lift that someone else found? Pick a pilot to see their track.'
                    : 'Explore shared lift across space, time, and altitude.'}</p>
            </div>
            {flights.length > 0 && <div className="day-stamp"><span>FLIGHT DAY</span><strong>{[...new Set(flights.map((flight) => flight.date).filter(Boolean))].join(' · ') || 'DATE NOT SET'}</strong></div>}
          </div>

          {error && <div className="error-banner" role="alert"><span>!</span><pre>{error}</pre><button type="button" aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}

          {flights.length === 0 ? (
            <div className={`empty-workspace ${dragging ? 'is-dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true) }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }} onDrop={onDrop}>
              <div className="empty-visual"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="sun-dot" /><span className="glider-mark">⌁</span></div>
              <span className="eyebrow">YOUR FLIGHT DAY, RECONSTRUCTED</span>
              <h2>Start with the tracklogs.</h2>
              <p>Drop IGC files or ZIP archives here to reveal flight phases, shared thermals, and the stories in between.</p>
              <button className="primary-button" type="button" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? 'Reading tracks…' : 'Choose flight files'} <span>↗</span></button>
              <span className="file-hint">.IGC TRACKLOGS · .ZIP ARCHIVES · ALL PROCESSING STAYS LOCAL</span>
              <div className="empty-footer"><span><i /> 100% IN-BROWSER</span><span>NO ACCOUNT REQUIRED</span></div>
            </div>
          ) : (
            <>
              <div className="stat-grid">
                <article className="stat-card"><span className="stat-label">PILOTS</span><strong>{pilots.length.toString().padStart(2, '0')}</strong><small>Across {flights.length} track{flights.length === 1 ? '' : 'logs'}</small><span className="stat-glyph">⌖</span></article>
                <article className="stat-card"><span className="stat-label">THERMALS</span><strong>{clusters.length.toString().padStart(2, '0')}</strong><small>Distinct thermals found</small><span className="stat-glyph">◉</span></article>
                <article className="stat-card"><span className="stat-label">FLIGHT TIME</span><strong>{formatTime(analyses.reduce((sum, analysis) => sum + analysis.duration, 0))}</strong><small>Combined time in air</small><span className="stat-glyph">◷</span></article>
                <article className="stat-card accent-card"><span className="stat-label">TOP FINDER</span><strong>{rankings[0]?.pilot ?? '—'}</strong><small>{rankings[0]?.found ?? 0} thermals found</small><span className="stat-glyph">↗</span></article>
              </div>
              <div className="tab-strip" role="tablist" aria-label="Flight analysis views">
                {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} className={activeTab === tab.id ? 'tab-button selected' : 'tab-button'} onClick={() => openTab(tab.id)}><span>{tab.number}</span>{tab.label}</button>)}
              </div>
              <MetricGuide />

              {activeTab === 'overview' && (
                <>
                {pilots.length > 0 && <MetricDistribution pilots={pilots} metric={distributionMetric} selectedName={highlightedPilot} ascending={sortAscending} onMetric={(metric) => { setDistributionMetric(metric); setSortKey(metric) }} onDirection={(ascending) => { setSortKey(distributionMetric); setSortAscending(ascending) }} />}
                <section className="panel leaderboard-panel">
                  <div className="panel-heading"><div><span className="eyebrow">THE BIG PICTURE</span><h2>Pilot breakdown</h2></div><span className="panel-meta">{pilots.length} PILOTS · SORTABLE</span></div>
                  {pilots.length === 0 ? <EmptyNotice title="No flight summaries yet" text="Upload valid IGC tracklogs to generate pilot metrics." /> : (
                    <>
                      <div className="phase-key" aria-label="Percentage bar color key"><strong>BAR KEY</strong><div>{phaseOrder.map((phase) => <span key={phase}><i style={{ background: phaseColors[phase] }} />{phaseLabels[phase]}</span>)}</div></div>
                      <div className="table-scroll"><table className="leaderboard-table">
                        <thead><tr><th>RANK</th><th>{sortLabel('pilot', 'PILOT')}</th><th>PHASE MIX · % OF FLIGHT</th>{phaseOrder.map((phase) => <th key={phase}>{sortLabel(phase, phase === 'topping' ? 'WEAK LIFT' : phase.toUpperCase())}</th>)}<th>{sortLabel('averageClimb', 'AVG CLIMB')}</th><th>{sortLabel('centeringScore', 'CENTERING')}</th><th>{sortLabel('duration', 'TIME')}</th></tr></thead>
                        <tbody>{sortedPilots.map((pilot, index) => (
                          <tr key={pilot.pilot} className={highlightedPilot === pilot.pilot ? 'highlighted-pilot' : undefined}>
                            <td><span className="rank-index">{String(index + 1).padStart(2, '0')}</span></td>
                            <td><button className="pilot-link" type="button" aria-pressed={highlightedPilot === pilot.pilot} onClick={() => setHighlightedPilot(pilot.pilot)}><i style={{ background: pilotColors[index % pilotColors.length] }} />{pilot.pilot}</button> <button className="sort-button" type="button" aria-label={`Open ${pilot.pilot} barogram`} onClick={() => setSelectedPilot(pilot)}>↗</button></td>
                            <td><div className="phase-bar" aria-label={`Flight phases: ${phaseOrder.map((phase) => `${phaseLabels[phase]} ${pilot.percentages[phase].toFixed(1)}%`).join(', ')}`}>{phaseOrder.map((phase) => <span key={phase} style={{ width: `${pilot.percentages[phase]}%`, background: phaseColors[phase] }} />)}</div></td>
                            {phaseOrder.map((phase) => <td key={phase} className="numeric-cell">{pilot.percentages[phase].toFixed(1)}<small>%</small></td>)}
                            <td className="numeric-cell">{pilot.averageClimb.toFixed(2)}<small> m/s</small></td>
                            <td><span className="score-pill">{pilot.centeringScore.toFixed(0)}</span></td>
                            <td className="duration-cell">{formatTime(pilot.duration)}</td>
                          </tr>
                        ))}</tbody>
                      </table></div>
                    </>
                  )}
                  <div className="panel-footnote"><small>Click a name to highlight the distribution; ↗ opens their barogram.</small></div>
                </section>
                </>
              )}

              {activeTab === 'chargers' && <ChargerBoard rankings={rankings} clusters={clusters} />}
              {activeTab === 'pimps' && <PimpBoard rankings={rankings} onPilot={(pilot) => openTab('thermals', pilot)} />}
              {activeTab === 'thermals' && (
                <ThermalExplorer
                  pilot={tracked}
                  onShowAll={() => openTab('thermals')}
                  clusters={mapClusters}
                  visibleClusters={visibleClusters}
                  selected={selectedCluster}
                  onSelect={setSelectedCluster}
                  timeline={currentTime}
                  minTime={minTime}
                  maxTime={maxTime}
                  onTimeline={setTimeline}
                  onReplay={setReplayCluster}
                />
              )}
            </>
          )}

          {flights.length > 0 && <div className="flight-tray"><span className="tray-label">LOADED TRACKLOGS</span>{flights.map((flight) => <span className="flight-chip" key={flight.id}><i />{flight.pilot}<small>{flight.fileName}</small><button type="button" aria-label={`Remove ${flight.fileName}`} onClick={() => setFlights((current) => current.filter((item) => item.id !== flight.id))}>×</button></span>)}</div>}
          <footer className="workspace-footer"><span>THERMAL · FLIGHT REVIEW <i>—</i> CLIENT-SIDE PERFORMANCE ANALYSIS</span><span>BUILT FOR THE DAY THAT STAYS WITH YOU</span></footer>
        </div>
      </section>
      {selectedPilot && <Suspense fallback={<div className="modal-backdrop"><span className="eyebrow">LOADING FLIGHT PROFILE…</span></div>}><PilotModal pilot={selectedPilot} onClose={() => setSelectedPilot(null)} /></Suspense>}
      {replayCluster && <Suspense fallback={<div className="modal-backdrop"><span className="eyebrow">LOADING THERMAL REPLAY…</span></div>}><ReplayModal cluster={replayCluster} analyses={analyses} onClose={() => setReplayCluster(null)} /></Suspense>}
    </main>
  )
}

function EmptyNotice({ title, text }: { title: string; text: string }) {
  return <div className="empty-notice"><span>◌</span><strong>{title}</strong><p>{text}</p></div>
}

function MetricGuide() {
  return (
    <details className="metric-guide">
      <summary>Metric guide <span>Phase labels, climb, centering, and shared-lift scores</span></summary>
      <div className="metric-guide-content">
        <section>
          <h3>Flight phases</h3>
          <dl>
            <div><dt>Gliding</dt><dd>Flight time outside the detected search and thermal phases, including travel between thermals.</dd></div>
            <div><dt>Searching</dt><dd>Time before a detected climb where altitude is maintained or gained within the configured search window, up to 3 minutes before the steady climb.</dd></div>
            <div><dt>Steady climbing</dt><dd>Starts when the smoothed climb rate reaches the configured share of that thermal's peak; ends when it falls below the weak-lift threshold after the peak.</dd></div>
            <div><dt>Weak lift / top</dt><dd>Thermal time after the peak when the smoothed climb rate falls below the weak-lift threshold, plus time spent circling on top with little sink before gliding off. It marks weaker lift, not a judgment that the time was wasted.</dd></div>
          </dl>
        </section>
        <section>
          <h3>Performance and shared lift</h3>
          <dl>
            <div><dt>Average climb</dt><dd>Time-weighted vertical speed across detected thermal intervals, in metres per second.</dd></div>
            <div><dt>Centering</dt><dd>A 0–100 score based on how much the rolling climb rate varies within thermals; higher means more consistent lift, not a measure of how circular the GPS track is.</dd></div>
            <div><dt>Finder / charger</dt><dd>The first pilot to start steady climbing in a thermal, plus anyone starting within the finder window after them. Later arrivals are pimps; charger credits count the finders of the thermals they joined.</dd></div>
            <div><dt>Thermal</dt><dd>When a pilot starts climbing, they join an existing thermal if a pilot was climbing or in weak lift on top there, within the thermal radius and height band, during the search time. The height band is a share of the joining pilot's highest-to-lowest flight height, centred on their height (50% means ±25%). Otherwise it is a new thermal. This chain of pilots counts as one thermal, and each pilot counts once in it.</dd></div>
          </dl>
        </section>
      </div>
    </details>
  )
}

function ChargerBoard({ rankings, clusters }: { rankings: ReturnType<typeof rankPilots>; clusters: ThermalCluster[] }) {
  const finders = rankings.filter((ranking) => ranking.found > 0)
  return (
    <section className="panel ranking-panel">
      <div className="panel-heading"><div><span className="eyebrow">THERMAL DISCOVERY</span><h2>Top chargers</h2><p className="panel-subtitle">First to turn in. The pilots who found the day's lift.</p></div><span className="panel-meta">{clusters.length} THERMAL CLUSTERS</span></div>
      {!finders.length ? <EmptyNotice title="No thermals detected" text="Thermals appear here once a track includes a sustained climbing turn." /> : (
        <div className="rank-list">{finders.map((pilot, index) => (
          <article className="rank-row" key={pilot.pilot}>
            <span className="rank-large">{String(index + 1).padStart(2, '0')}</span><span className="rank-medal">{index === 0 ? '✦' : '↗'}</span><div className="rank-name"><strong>{pilot.pilot}</strong><small>{pilot.solo} solo · {pilot.shared} shared finds</small></div>
            <div className="rank-meter"><span style={{ width: `${Math.max(5, pilot.found / Math.max(1, finders[0].found) * 100)}%` }} /></div><strong className="rank-count">{pilot.found}<small> found</small></strong>
          </article>
        ))}</div>
      )}
      <div className="rank-insight"><span>✦</span><p>Finders are the pilots who started climbing in a thermal first—or within the finder window of the first.</p><strong>{clusters.filter((cluster) => cluster.joins.length === 1).length} SOLO FIND THERMALS</strong></div>
    </section>
  )
}

function PimpBoard({ rankings, onPilot }: { rankings: ReturnType<typeof rankPilots>; onPilot: (pilot: string) => void }) {
  const pimps = rankings.filter((ranking) => ranking.joined > 0).sort((a, b) => b.joined - a.joined || b.pimped - a.pimped)
  return (
    <section className="panel ranking-panel">
      <div className="panel-heading"><div><span className="eyebrow">LATE ARRIVALS</span><h2>Top pimps</h2><p className="panel-subtitle">Who joined another pilot's lift? Click a name to see their track and thermals.</p></div><span className="panel-meta">{pimps.length} PILOTS</span></div>
      {!pimps.length ? <EmptyNotice title="No pimps yet" text="Pimps appear when pilots join a thermal after the finder window." /> : (
        <div className="rank-list">{pimps.map((pilot, index) => (
          <article className="rank-row" key={pilot.pilot}>
            <span className="rank-large">{String(index + 1).padStart(2, '0')}</span><span className="rank-medal">↘</span><div className="rank-name"><button className="pilot-link" type="button" onClick={() => onPilot(pilot.pilot)}>{pilot.pilot}</button><small>{pilot.pimped} charger credits</small></div>
            <div className="rank-meter"><span style={{ width: `${Math.max(5, pilot.joined / pimps[0].joined * 100)}%` }} /></div><strong className="rank-count">{pilot.joined}<small> joined</small></strong>
          </article>
        ))}</div>
      )}
    </section>
  )
}

function ThermalExplorer({
  pilot,
  onShowAll,
  clusters,
  visibleClusters,
  selected,
  onSelect,
  timeline,
  minTime,
  maxTime,
  onTimeline,
  onReplay,
}: {
  pilot: PilotSummary | null
  onShowAll: () => void
  clusters: ThermalCluster[]
  visibleClusters: ThermalCluster[]
  selected: ThermalCluster | null
  onSelect: (cluster: ThermalCluster) => void
  timeline: number
  minTime: number
  maxTime: number
  onTimeline: (time: number) => void
  onReplay: (cluster: ThermalCluster) => void
}) {
  const current = visibleClusters.find((cluster) => cluster.id === selected?.id) ?? null
  const panel = useRef<HTMLElement>(null)
  const pilotName = pilot?.pilot
  useEffect(() => {
    if (pilotName) panel.current?.scrollIntoView({ block: 'start' })
  }, [pilotName])
  const tracks = pilot?.flights.map((analysis) => analysis.flight) ?? []
  const points = [...clusters, ...tracks.flatMap((flight) => sampleFixes(flight.fixes))]
  return (
    <section className="panel thermal-panel" ref={panel}>
      <div className="panel-heading"><div><span className="eyebrow">{pilot ? 'PILOT TRACK' : 'SPATIAL & TEMPORAL OVERVIEW'}</span><h2>{pilot ? pilot.pilot : 'Where the lift gathered'}</h2><p className="panel-subtitle">{pilot ? 'Gold markers: thermals they found. Pink: thermals they pimped. Click one to see who joined.' : 'Select a thermal to inspect its pilots or replay the climb in 3D.'}</p>{pilot && <button className="quiet-button" type="button" onClick={onShowAll}>← Show all thermals</button>}</div><span className="panel-meta">{visibleClusters.length} / {clusters.length} THERMALS</span></div>
      {!points.length ? <EmptyNotice title="No shared lift to plot" text="Once thermals are identified, their positions and shared pilots appear here." /> : (
        <>
          <div className="map-and-detail">
            <div className="thermal-map">
              <div className="map-label"><span>{pilot ? '2D TRACK' : 'THERMAL MAP'}</span><span>● {visibleClusters.length} VISIBLE</span></div>
              <ZoomableThermalMap key={`${pilotName ?? ''}|${clusters.map((cluster) => `${cluster.id}:${cluster.latitude}:${cluster.longitude}`).join('|')}`} fitPoints={points} tracks={tracks} pilot={pilotName} visibleClusters={visibleClusters} selected={current} onSelect={onSelect} />
              <div className="map-foot">{pilot
                ? <span>{phaseOrder.map((phase) => <span className="track-key" key={phase}><i style={{ background: phaseColors[phase] }} />{phaseLabels[phase]}</span>)}</span>
                : <span>◎ {clusters.length} thermals across the day</span>}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></div>
            </div>
            <aside className="thermal-detail">
              {current ? <>
                <span className="eyebrow">THERMAL</span><h3>{timeOfDay(current.joins[0].time)} <small>UTC</small></h3><p className="detail-coordinate">{Math.abs(current.latitude).toFixed(4)}° {current.latitude < 0 ? 'S' : 'N'}&nbsp; · &nbsp;{Math.abs(current.longitude).toFixed(4)}° {current.longitude < 0 ? 'W' : 'E'}</p>
                <div className="thermal-stat"><span>PILOTS IN LIFT</span><strong>{current.joins.length}</strong></div><div className="thermal-stat"><span>PEAK CLIMB</span><strong>{current.peakClimb.toFixed(2)} <small>m/s</small></strong></div>
                <div className="participant-group"><span>FOUND BY</span>{current.joins.filter((join) => join.finder).map((join) => <span className="participant-chip charger-chip" key={join.pilot} aria-current={join.pilot === pilotName || undefined}>✦ {join.pilot} · {timeOfDay(join.time)}</span>)}</div>
                <div className="participant-group"><span>JOINED AFTERWARDS</span>{current.pimps.length
                  ? <ol className="join-order">{current.joins.filter((join) => !join.finder).map((join) => <li key={join.pilot} aria-current={join.pilot === pilotName || undefined}>{join.pilot}<small>{timeOfDay(join.time)} · +{formatTime(join.time - current.joins[0].time)}</small></li>)}</ol>
                  : <small>Nobody</small>}</div>
                <button className="primary-button replay-launch" type="button" onClick={() => onReplay(current)}>Watch 3D replay <span>↗</span></button>
              </> : <div className="detail-placeholder"><span>◎</span><strong>Select a thermal</strong><p>Choose a marker on the map to see who found and joined it.</p></div>}
            </aside>
          </div>
          <div className="timeline-control"><div className="timeline-title"><span>DAY TIMELINE</span><strong>{timeOfDay(timeline)}</strong><small>UTC</small></div>
            <input aria-label="Filter thermals by time" className="range-input" type="range" min={minTime} max={Math.max(minTime + 1, maxTime)} value={timeline} onChange={(event) => onTimeline(Number(event.target.value))} />
            <div className="range-caption"><span>{timeOfDay(minTime)}</span><span>{timeOfDay(maxTime)}</span></div>
          </div>
          <div className="thermal-list">{visibleClusters.slice().sort((a, b) => a.joins[0].time - b.joins[0].time).map((cluster) => <button className={selected?.id === cluster.id ? 'thermal-chip active' : 'thermal-chip'} type="button" key={cluster.id} onClick={() => onSelect(cluster)}><i />{timeOfDay(cluster.joins[0].time)}<span>{cluster.joins.length} pilots</span><b>{cluster.peakClimb.toFixed(1)} m/s</b></button>)}</div>
          <p className="thermal-local-note"><span>↗</span> Flight data stays in your browser. The map uses free OpenStreetMap tiles and needs an internet connection; no API key is required.</p>
        </>
      )}
    </section>
  )
}

function sampleFixes(fixes: Fix[]) {
  const step = Math.max(1, Math.ceil(fixes.length / 2000))
  return fixes.filter((_, index) => index % step === 0 || index === fixes.length - 1)
}

function ZoomableThermalMap({
  fitPoints,
  tracks,
  pilot,
  visibleClusters,
  selected,
  onSelect,
}: {
  fitPoints: Array<{ latitude: number; longitude: number }>
  tracks: Flight[]
  pilot?: string
  visibleClusters: ThermalCluster[]
  selected: ThermalCluster | null
  onSelect: (cluster: ThermalCluster) => void
}) {
  const view = initialMapView(fitPoints)
  const [center, setCenter] = useState({ latitude: view.latitude, longitude: view.longitude })
  const [zoom, setZoom] = useState(view.zoom)
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ startX: number; startY: number; centerX: number; centerY: number } | null>(null)
  const centerPoint = projectMapPoint(center.latitude, center.longitude, zoom)
  const originX = centerPoint.x - mapWidth / 2
  const originY = centerPoint.y - mapHeight / 2
  const tileCount = 2 ** zoom
  const tiles = []
  for (let x = Math.floor(originX / tileSize); x <= Math.floor((originX + mapWidth) / tileSize); x += 1) {
    for (let y = Math.max(0, Math.floor(originY / tileSize)); y <= Math.min(tileCount - 1, Math.floor((originY + mapHeight) / tileSize)); y += 1) {
      const wrappedX = ((x % tileCount) + tileCount) % tileCount
      tiles.push({
        key: `${zoom}/${x}/${y}`,
        x: x * tileSize - originX,
        y: y * tileSize - originY,
        url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${y}.png`,
      })
    }
  }
  const toMap = ({ latitude, longitude }: { latitude: number; longitude: number }) => {
    const point = projectMapPoint(latitude, longitude, zoom)
    return { x: point.x - originX, y: point.y - originY }
  }
  const points = visibleClusters.map((cluster) => {
    const join = cluster.joins.find((item) => item.pilot === pilot)
    return { cluster, join, ...toMap(join ?? cluster) }
  })
  // One polyline per run of the same flight phase, sharing end points so the track stays continuous.
  const segments = tracks.flatMap((flight) => {
    const runs: Array<{ key: string; phase: FlightPhase; path: string[] }> = []
    sampleFixes(flight.fixes).forEach((fix, index) => {
      const { x, y } = toMap(fix)
      const point = `${x.toFixed(1)},${y.toFixed(1)}`
      const phase = fix.phase ?? 'gliding'
      const run = runs[runs.length - 1]
      run?.path.push(point)
      if (run?.phase !== phase) runs.push({ key: `${flight.id}-${index}`, phase, path: [point] })
    })
    return runs
  })

  function changeZoom(amount: number) {
    setZoom((current) => Math.max(2, Math.min(18, current + amount)))
  }

  function handlePointerDown(event: PointerEvent<SVGSVGElement>) {
    if ((event.target as Element).closest('.map-marker')) return
    const point = projectMapPoint(center.latitude, center.longitude, zoom)
    drag.current = { startX: event.clientX, startY: event.clientY, centerX: point.x, centerY: point.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    if (!drag.current || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const next = unprojectMapPoint(
      drag.current.centerX - (event.clientX - drag.current.startX) * mapWidth / rect.width,
      drag.current.centerY - (event.clientY - drag.current.startY) * mapHeight / rect.height,
      zoom,
    )
    setCenter(next)
  }

  function handleWheel(event: WheelEvent<SVGSVGElement>) {
    event.preventDefault()
    changeZoom(event.deltaY < 0 ? 1 : -1)
  }

  return (
    <div className="map-canvas">
      <svg ref={svgRef} viewBox={`0 0 ${mapWidth} ${mapHeight}`} role="img" aria-label="Zoomable OpenStreetMap showing thermal clusters" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onWheel={handleWheel}>
        {tiles.map((tile) => <image key={tile.key} href={tile.url} x={tile.x} y={tile.y} width={tileSize} height={tileSize} />)}
        {segments.map((segment) => <g key={segment.key} fill="none" strokeLinejoin="round" strokeLinecap="round" pointerEvents="none">
          <polyline points={segment.path.join(' ')} stroke="#080f24" strokeWidth="4" strokeOpacity=".75" />
          <polyline points={segment.path.join(' ')} stroke={phaseColors[segment.phase]} strokeWidth="2" />
        </g>)}
        {points.map(({ cluster, join, x, y }) => {
          const color = join?.finder ? '#ffd166' : '#c71f70'
          const active = selected?.id === cluster.id
          const time = timeOfDay(join?.time ?? cluster.joins[0].time)
          const role = join ? `, ${join.finder ? 'found' : 'pimped'} by ${join.pilot}` : ''
          return <g key={cluster.id} className="map-marker" role="button" tabIndex={0} aria-label={`Thermal with ${cluster.joins.length} pilots, ${time}${role}`} onClick={() => onSelect(cluster)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(cluster) } }}>
            <circle cx={x} cy={y} r={pilot ? 14 : 30} fill="transparent" pointerEvents="all" />
            <circle cx={x} cy={y} r={pilot ? (active ? 14 : 10) : active ? 24 : 16 + Math.min(12, cluster.joins.length * 3)} fill={pilot ? color : '#ff4fa0'} fillOpacity=".25" stroke={active ? '#ffd166' : color} strokeWidth="2" />
            <circle cx={x} cy={y} r="6" fill={!pilot && active ? '#ffd166' : color} stroke={active ? '#080f24' : '#fff'} strokeWidth={active ? 2.5 : 1.5} /><text x={x + 13} y={y - 10}>{time}</text><title>{cluster.joins.map((item) => item.pilot).join(' → ')}</title>
          </g>
        })}
      </svg>
      <div className="map-controls" aria-label="Map zoom controls">
        <button type="button" aria-label="Zoom in" onClick={() => changeZoom(1)}>+</button>
        <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-1)}>−</button>
      </div>
      <span className="map-zoom-level">{zoom}×</span>
    </div>
  )
}

export default App
