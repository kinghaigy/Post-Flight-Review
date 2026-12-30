import { useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { phaseColors, phaseLabels, type FlightAnalysis, type FlightPhase } from '../engine/types'

interface PilotDetails {
  pilot: string
  flights: FlightAnalysis[]
}

const phases: FlightPhase[] = ['gliding', 'searching', 'climbing', 'topping']

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  return [Math.floor(safe / 3600), Math.floor((safe % 3600) / 60), safe % 60]
    .map((part) => String(part).padStart(2, '0')).join(':')
}

function PilotModal({ pilot, onClose }: { pilot: PilotDetails; onClose: () => void }) {
  const [flightIndex, setFlightIndex] = useState(0)
  const flight = pilot.flights[flightIndex]
  const fixes = flight.flight.fixes
  const sampled = fixes.filter((_, index) => index % Math.max(1, Math.ceil(fixes.length / 700)) === 0)
  const altitudeValues = sampled.map((fix) => fix.altitude)
  const minAltitude = Math.min(...altitudeValues)
  const altitudeRange = Math.max(1, Math.max(...altitudeValues) - minAltitude)
  const chartData = sampled.map((fix) => ({
    time: formatTime(fix.time - fixes[0].time),
    altitude: fix.altitude,
    gliding: fix.phase === 'gliding' ? fix.altitude : null,
    searching: fix.phase === 'searching' ? fix.altitude : null,
    climbing: fix.phase === 'climbing' ? fix.altitude : null,
    topping: fix.phase === 'topping' ? fix.altitude : null,
  }))
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="pilot-modal" role="dialog" aria-modal="true" aria-labelledby="pilot-heading" onClick={(event) => event.stopPropagation()}>
        <header className="modal-heading">
          <div><span className="eyebrow">PILOT FLIGHT PROFILE</span><h2 id="pilot-heading">{pilot.pilot}</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close pilot details">×</button>
        </header>
        <div className="pilot-flight-select">
          <span>{flight.flight.date || 'Undated flight'} · {flight.flight.fileName}</span>
          {pilot.flights.length > 1 && <select value={flightIndex} onChange={(event) => setFlightIndex(Number(event.target.value))}>
            {pilot.flights.map((item, index) => <option key={item.flight.id} value={index}>{item.flight.fileName}</option>)}
          </select>}
        </div>
        <div className="barogram">
          <ResponsiveContainer width="100%" height={255}>
            <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="time" minTickGap={50} tick={{ fill: 'var(--muted)', fontSize: 10 }} />
              <YAxis domain={[Math.floor(minAltitude / 100) * 100, Math.ceil((minAltitude + altitudeRange) / 100) * 100]} tick={{ fill: 'var(--muted)', fontSize: 10 }} width={46} />
              <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8 }} />
              {phases.map((phase) => <Line key={phase} dataKey={phase} type="monotone" stroke={phaseColors[phase]} strokeWidth={1.8} dot={false} connectNulls isAnimationActive={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="phase-legend">{phases.map((phase) => <span key={phase}><i style={{ background: phaseColors[phase] }} />{phaseLabels[phase]}</span>)}</div>
        <p className="metric-explanation">Average climb is the time-weighted vertical speed during detected thermals. Centering (0–100) reflects how consistently the rolling climb rate holds; it is not a measure of GPS-track circularity.</p>
        <div className="detail-stats">
          {phases.map((phase) => <div key={phase}><span>{phaseLabels[phase]}</span><strong>{formatTime(flight.durations[phase])} <small>{flight.percentages[phase].toFixed(1)}%</small></strong></div>)}
          <div><span>Average climb</span><strong>{flight.averageClimb.toFixed(2)} m/s</strong></div>
          <div><span>Centering</span><strong>{flight.centeringScore.toFixed(0)} / 100</strong></div>
        </div>
      </section>
    </div>
  )
}

export default PilotModal
