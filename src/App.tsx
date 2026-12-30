import JSZip from 'jszip'
import { lazy, Suspense, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { analyzeFlight } from './engine/analyze'
import { buildPimpMatrix, clusterThermals, rankPilots, type ThermalCluster } from './engine/cluster'
import { parseIgc } from './engine/igc'
import {
  defaultSettings,
  phaseColors,
  phaseLabels,
  type AnalysisSettings,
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
type SortKey = 'pilot' | FlightPhase | 'averageClimb' | 'centeringScore'

const phaseOrder: FlightPhase[] = ['gliding', 'searching', 'climbing', 'topping']
const pilotColors = ['#f0b34c', '#59b997', '#77a9fa', '#e87979', '#bd91e8', '#55c6cf', '#ef8cbb']
const tabs: Array<{ id: Tab; label: string; number: string }> = [
  { id: 'overview', label: 'Flight rankings', number: '01' },
  { id: 'chargers', label: 'Thermal finders', number: '02' },
  { id: 'pimps', label: 'Pimp matrix', number: '03' },
  { id: 'thermals', label: 'Thermal map', number: '04' },
]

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
}: {
  settings: AnalysisSettings
  onChange: (settings: AnalysisSettings) => void
}) {
  const [open, setOpen] = useState(false)
  const controls: Array<{ key: keyof AnalysisSettings; label: string; unit: string; min: number; max: number; step: number }> = [
    { key: 'searchTriggerWindow', label: 'Search trigger window', unit: 's', min: 1, max: 30, step: 1 },
    { key: 'rollingClimbWindow', label: 'Rolling climb window', unit: 's', min: 5, max: 90, step: 1 },
    { key: 'steadyClimbThreshold', label: 'Steady climb threshold', unit: '%', min: 10, max: 90, step: 1 },
    { key: 'weakLiftThreshold', label: 'Weak lift threshold', unit: '%', min: 20, max: 100, step: 1 },
    { key: 'clusterRadius', label: 'Thermal cluster radius', unit: 'm', min: 100, max: 2000, step: 50 },
    { key: 'chargerWindow', label: 'Charger window', unit: 's', min: 5, max: 90, step: 1 },
    { key: 'centeringWindow', label: 'Centering window', unit: 's', min: 3, max: 30, step: 1 },
  ]
  return (
    <section className={`settings-panel ${open ? 'is-open' : ''}`}>
      <button className="settings-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="settings-icon">⌘</span><span><strong>Analysis settings</strong><small>Adjust flight scoring</small></span><span className="chevron">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="settings-fields">{controls.map((control) => (
        <label className="setting-control" key={control.key}>
          <span>{control.label}<b>{settings[control.key]}{control.unit}</b></span>
          <input type="range" min={control.min} max={control.max} step={control.step} value={settings[control.key]} onChange={(event) => onChange({ ...settings, [control.key]: Number(event.target.value) })} />
        </label>
      ))}</div>}
    </section>
  )
}

function App() {
  const [flights, setFlights] = useState<Flight[]>([])
  const [settings, setSettings] = useState(defaultSettings)
  const [activeTab, setActiveTab] = useState<Tab>('overview')
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('climbing')
  const [sortAscending, setSortAscending] = useState(false)
  const [selectedPilot, setSelectedPilot] = useState<PilotSummary | null>(null)
  const [selectedCluster, setSelectedCluster] = useState<ThermalCluster | null>(null)
  const [replayCluster, setReplayCluster] = useState<ThermalCluster | null>(null)
  const [timeline, setTimeline] = useState<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const analyses = useMemo(() => flights.map((flight) => analyzeFlight(flight, settings)), [flights, settings])
  const clusters = useMemo(() => clusterThermals(analyses, settings), [analyses, settings])
  const rankings = useMemo(() => rankPilots(analyses, clusters), [analyses, clusters])
  const pilots = useMemo(() => summarize(analyses), [analyses])
  const sortedPilots = useMemo(() => [...pilots].sort((a, b) => {
    const valueFor = (pilot: PilotSummary) => {
      if (sortKey === 'pilot') return pilot.pilot
      if (phaseOrder.includes(sortKey as FlightPhase)) return pilot.percentages[sortKey as FlightPhase]
      if (sortKey === 'averageClimb') return pilot.averageClimb
      return pilot.centeringScore
    }
    const left = valueFor(a)
    const right = valueFor(b)
    const comparison = typeof left === 'string' ? left.localeCompare(right as string) : left - (right as number)
    return comparison * (sortAscending ? 1 : -1)
  }), [pilots, sortAscending, sortKey])
  const minTime = clusters.length ? Math.min(...clusters.map((cluster) => cluster.start)) : 0
  const maxTime = clusters.length ? Math.max(...clusters.map((cluster) => cluster.end)) : 0
  const currentTime = timeline ?? maxTime
  const visibleClusters = clusters.filter((cluster) => cluster.start <= currentTime)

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
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActiveTab('overview') }}>
          <span className="brand-mark"><span>↗</span></span><span><b>THERMAL</b><small>FLIGHT REVIEW</small></span>
        </a>
        <div className="side-caption">FLIGHT ANALYSIS</div>
        <nav className="side-nav" aria-label="Dashboard sections">
          {tabs.map((tab) => (
            <button key={tab.id} type="button" className={activeTab === tab.id ? 'nav-item active' : 'nav-item'} onClick={() => setActiveTab(tab.id)}>
              <span className="nav-number">{tab.number}</span><span>{tab.label}</span>{activeTab === tab.id && <i />}
            </button>
          ))}
        </nav>
        <SettingsPanel settings={settings} onChange={setSettings} />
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
                    ? 'Follow the connections between thermal finders and followers.'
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
                <article className="stat-card"><span className="stat-label">THERMALS</span><strong>{clusters.length.toString().padStart(2, '0')}</strong><small>Shared lift clusters</small><span className="stat-glyph">◉</span></article>
                <article className="stat-card"><span className="stat-label">FLIGHT TIME</span><strong>{formatTime(analyses.reduce((sum, analysis) => sum + analysis.duration, 0))}</strong><small>Combined time in air</small><span className="stat-glyph">◷</span></article>
                <article className="stat-card accent-card"><span className="stat-label">TOP FINDER</span><strong>{rankings[0]?.pilot ?? '—'}</strong><small>{rankings[0]?.found ?? 0} thermals found</small><span className="stat-glyph">↗</span></article>
              </div>
              <div className="tab-strip" role="tablist" aria-label="Flight analysis views">
                {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} className={activeTab === tab.id ? 'tab-button selected' : 'tab-button'} onClick={() => setActiveTab(tab.id)}><span>{tab.number}</span>{tab.label}</button>)}
              </div>

              {activeTab === 'overview' && (
                <section className="panel leaderboard-panel">
                  <div className="panel-heading"><div><span className="eyebrow">THE BIG PICTURE</span><h2>Pilot breakdown</h2></div><span className="panel-meta">{pilots.length} PILOTS · SORTABLE</span></div>
                  {pilots.length === 0 ? <EmptyNotice title="No flight summaries yet" text="Upload valid IGC tracklogs to generate pilot metrics." /> : (
                    <div className="table-scroll"><table className="leaderboard-table">
                      <thead><tr><th>RANK</th><th>{sortLabel('pilot', 'PILOT')}</th><th>PHASE MIX · % OF FLIGHT</th>{phaseOrder.map((phase) => <th key={phase}>{sortLabel(phase, phase === 'topping' ? 'WEAK LIFT' : phase.toUpperCase())}</th>)}<th>{sortLabel('averageClimb', 'AVG CLIMB')}</th><th>{sortLabel('centeringScore', 'CENTERING')}</th><th>TIME</th></tr></thead>
                      <tbody>{sortedPilots.map((pilot, index) => (
                        <tr key={pilot.pilot} onClick={() => setSelectedPilot(pilot)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter') setSelectedPilot(pilot) }}>
                          <td><span className="rank-index">{String(index + 1).padStart(2, '0')}</span></td>
                          <td><button className="pilot-link" type="button" onClick={(event) => { event.stopPropagation(); setSelectedPilot(pilot) }}><i style={{ background: pilotColors[index % pilotColors.length] }} />{pilot.pilot}<span>↗</span></button></td>
                          <td><div className="phase-bar" aria-label={`Flight phases: ${phaseOrder.map((phase) => `${phaseLabels[phase]} ${pilot.percentages[phase].toFixed(1)}%`).join(', ')}`}>{phaseOrder.map((phase) => <span key={phase} style={{ width: `${pilot.percentages[phase]}%`, background: phaseColors[phase] }} />)}</div></td>
                          {phaseOrder.map((phase) => <td key={phase} className="numeric-cell">{pilot.percentages[phase].toFixed(1)}<small>%</small></td>)}
                          <td className="numeric-cell">{pilot.averageClimb.toFixed(2)}<small> m/s</small></td>
                          <td><span className="score-pill">{pilot.centeringScore.toFixed(0)}</span></td>
                          <td className="duration-cell">{formatTime(pilot.duration)}</td>
                        </tr>
                      ))}</tbody>
                    </table></div>
                  )}
                  <div className="panel-footnote"><span>PHASE DISTRIBUTION</span><div>{phaseOrder.map((phase) => <span key={phase}><i style={{ background: phaseColors[phase] }} />{phaseLabels[phase]}</span>)}</div><small>Click a pilot to inspect their barogram</small></div>
                </section>
              )}

              {activeTab === 'chargers' && <ChargerBoard rankings={rankings} clusters={clusters} />}
              {activeTab === 'pimps' && <PimpBoard rankings={rankings} clusters={clusters} />}
              {activeTab === 'thermals' && (
                <ThermalExplorer
                  clusters={clusters}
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
      <div className="rank-insight"><span>✦</span><p>Finders are the pilots who entered a shared thermal first—or joined within the charger window.</p><strong>{clusters.filter((cluster) => cluster.chargers.length === 1).length} SOLO FIND THERMALS</strong></div>
    </section>
  )
}

function PimpBoard({ rankings, clusters }: { rankings: ReturnType<typeof rankPilots>; clusters: ThermalCluster[] }) {
  const pilots = rankings.map((ranking) => ranking.pilot)
  const matrix = buildPimpMatrix(clusters, pilots)
  const max = Math.max(1, ...matrix.flat())
  const followers = rankings.filter((ranking) => ranking.joined > 0).sort((a, b) => b.joined - a.joined || b.pimped - a.pimped)
  return (
    <div className="pimp-layout">
      <section className="panel ranking-panel pimp-leaderboard">
        <div className="panel-heading"><div><span className="eyebrow">LATE ARRIVALS</span><h2>Top followers</h2><p className="panel-subtitle">Who joined another pilot's lift?</p></div><span className="panel-meta">{followers.length} PILOTS</span></div>
        {!followers.length ? <EmptyNotice title="No late joins yet" text="Followers appear when pilots join a cluster after the charger window." /> : <div className="rank-list">{followers.map((pilot, index) => <article className="rank-row" key={pilot.pilot}><span className="rank-large">{String(index + 1).padStart(2, '0')}</span><span className="rank-medal">↘</span><div className="rank-name"><strong>{pilot.pilot}</strong><small>{pilot.pimped} charger credits</small></div><strong className="rank-count">{pilot.joined}<small> joined</small></strong></article>)}</div>}
      </section>
      <section className="panel matrix-panel">
        <div className="panel-heading"><div><span className="eyebrow">PILOT-TO-PILOT</span><h2>The pimp matrix</h2><p className="panel-subtitle">Rows follow the pilot; columns credit each charger.</p></div><span className="panel-meta">PIMP → CHARGER</span></div>
        {!pilots.length ? <EmptyNotice title="The matrix is empty" text="Upload flights with shared thermals to compare pilot pairs." /> : (
          <div className="matrix-scroll"><table className="pimp-matrix"><thead><tr><th>FOLLOWER ↓</th>{pilots.map((pilot) => <th key={pilot} title={pilot}>{pilot}</th>)}</tr></thead><tbody>{pilots.map((pimp, row) => <tr key={pimp}><th>{pimp}</th>{pilots.map((charger, column) => <td key={charger} className={pimp === charger ? 'diagonal' : ''} style={pimp !== charger && matrix[row][column] ? { background: `rgba(83, 189, 149, ${0.16 + matrix[row][column] / max * 0.72})`, color: '#e6fff4' } : undefined}>{pimp === charger ? '—' : matrix[row][column] || '·'}</td>)}</tr>)}</tbody></table></div>
        )}
        <div className="matrix-caption"><span>FEWER</span><i /><i /><i /><i /><span>MORE SHARED LIFTS</span></div>
      </section>
    </div>
  )
}

function ThermalExplorer({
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
  const latitudes = clusters.map((cluster) => cluster.latitude)
  const longitudes = clusters.map((cluster) => cluster.longitude)
  const minLat = Math.min(...latitudes)
  const maxLat = Math.max(...latitudes)
  const minLon = Math.min(...longitudes)
  const maxLon = Math.max(...longitudes)
  const points = visibleClusters.map((cluster) => ({
    cluster,
    x: 55 + (cluster.longitude - minLon) / Math.max(0.00001, maxLon - minLon) * 730,
    y: 45 + (maxLat - cluster.latitude) / Math.max(0.00001, maxLat - minLat) * 310,
  }))
  const current = selected && visibleClusters.some((cluster) => cluster.id === selected.id) ? selected : null
  return (
    <section className="panel thermal-panel">
      <div className="panel-heading"><div><span className="eyebrow">SPATIAL & TEMPORAL OVERVIEW</span><h2>Where the lift gathered</h2><p className="panel-subtitle">Select a thermal to inspect its pilots or replay the climb in 3D.</p></div><span className="panel-meta">{visibleClusters.length} / {clusters.length} CLUSTERS</span></div>
      {!clusters.length ? <EmptyNotice title="No shared lift to plot" text="Once thermals are identified, their positions and shared pilots appear here." /> : (
        <>
          <div className="map-and-detail">
            <div className="thermal-map">
              <div className="map-label"><span>THERMAL CLUSTER MAP</span><span>● {visibleClusters.length} VISIBLE</span></div>
              <svg viewBox="0 0 840 400" role="img" aria-label="Interactive map showing clustered thermals">
                <defs><pattern id="map-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M 40 0 L 0 0 0 40" fill="none" stroke="#34423b" strokeWidth="0.7" /></pattern><radialGradient id="map-glow"><stop stopColor="#68c99d" stopOpacity=".12" /><stop offset="1" stopColor="#68c99d" stopOpacity="0" /></radialGradient></defs>
                <rect width="840" height="400" fill="url(#map-grid)" /><ellipse cx="420" cy="200" rx="360" ry="180" fill="url(#map-glow)" />
                <path d="M40 315 C150 270 130 220 250 250 S380 185 485 210 610 105 800 140" fill="none" stroke="#465e50" strokeWidth="2" strokeDasharray="5 8" />
                {points.map(({ cluster, x, y }) => <g key={cluster.id} className="map-marker" role="button" tabIndex={0} aria-label={`Thermal cluster with ${cluster.thermals.length} pilots, ${timeOfDay(cluster.start)}`} onClick={() => onSelect(cluster)} onKeyDown={(event) => { if (event.key === 'Enter') onSelect(cluster) }}>
                  <circle cx={x} cy={y} r="30" fill="transparent" pointerEvents="all" />
                  <circle cx={x} cy={y} r={selected?.id === cluster.id ? 24 : 16 + Math.min(12, cluster.thermals.length * 3)} fill="#58c391" fillOpacity=".12" stroke={selected?.id === cluster.id ? '#ecbe5b' : '#58c391'} strokeOpacity=".7" />
                  <circle cx={x} cy={y} r="6" fill={selected?.id === cluster.id ? '#f0b34c' : '#63d19d'} /><text x={x + 17} y={y - 12}>{timeOfDay(cluster.start)}</text><title>{cluster.chargers.join(', ')}{cluster.pimps.length ? ` · ${cluster.pimps.join(', ')}` : ''}</title>
                </g>)}
              </svg>
              <div className="map-foot"><span>◎ {clusters.length > 1 ? `${clusters.length} lift clusters across the day` : 'Cluster positions from IGC tracklogs'}</span><span>GRID ≈ RELATIVE DISTANCE</span></div>
            </div>
            <aside className="thermal-detail">
              {current ? <>
                <span className="eyebrow">THERMAL CLUSTER</span><h3>{timeOfDay(current.start)} <small>UTC</small></h3><p className="detail-coordinate">{current.latitude.toFixed(4)}° N&nbsp; · &nbsp;{current.longitude.toFixed(4)}° E</p>
                <div className="thermal-stat"><span>PILOTS IN LIFT</span><strong>{current.thermals.length}</strong></div><div className="thermal-stat"><span>PEAK CLIMB</span><strong>{current.peakClimb.toFixed(2)} <small>m/s</small></strong></div>
                <div className="participant-group"><span>CHARGERS</span>{current.chargers.length ? current.chargers.map((pilot) => <span className="participant-chip charger-chip" key={pilot}>✦ {pilot}</span>) : <small>—</small>}</div>
                <div className="participant-group"><span>FOLLOWERS</span>{current.pimps.length ? current.pimps.map((pilot) => <span className="participant-chip" key={pilot}>↘ {pilot}</span>) : <small>—</small>}</div>
                <button className="primary-button replay-launch" type="button" onClick={() => onReplay(current)}>Watch 3D replay <span>↗</span></button>
              </> : <div className="detail-placeholder"><span>◎</span><strong>Select a thermal</strong><p>Choose a marker on the map to see its pilots and climb.</p></div>}
            </aside>
          </div>
          <div className="timeline-control"><div className="timeline-title"><span>DAY TIMELINE</span><strong>{timeOfDay(timeline)}</strong><small>UTC</small></div>
            <input aria-label="Filter thermal clusters by time" className="range-input" type="range" min={minTime} max={Math.max(minTime + 1, maxTime)} value={timeline} onChange={(event) => onTimeline(Number(event.target.value))} />
            <div className="range-caption"><span>{timeOfDay(minTime)}</span><span>{timeOfDay(maxTime)}</span></div>
          </div>
          <div className="thermal-list">{visibleClusters.slice().sort((a, b) => a.start - b.start).map((cluster) => <button className={selected?.id === cluster.id ? 'thermal-chip active' : 'thermal-chip'} type="button" key={cluster.id} onClick={() => onSelect(cluster)}><i />{timeOfDay(cluster.start)}<span>{cluster.thermals.length} pilots</span><b>{cluster.peakClimb.toFixed(1)} m/s</b></button>)}</div>
          <p className="thermal-local-note"><span>↗</span> Coordinates are rendered from the uploaded flight tracks. Map rendering is entirely local.</p>
        </>
      )}
    </section>
  )
}

export default App
