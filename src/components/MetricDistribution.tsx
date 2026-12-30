import { useState } from 'react'
import { distributionMetrics, distributionBins, metricValue, type DistributionMetric, type DistributionPilot } from '../engine/distribution'

export default function MetricDistribution({
  pilots, metric, selectedName, ascending, onMetric, onDirection,
}: {
  pilots: DistributionPilot[]
  metric: DistributionMetric
  selectedName: string | null
  ascending: boolean
  onMetric: (metric: DistributionMetric) => void
  onDirection: (ascending: boolean) => void
}) {
  const [hoveredBin, setHoveredBin] = useState<number | null>(null)
  const definition = distributionMetrics.find((item) => item.key === metric)!
  const values = pilots.map((pilot) => metricValue(pilot, metric))
  const bins = distributionBins(values)
  if (!bins.length) return <section className="panel distribution-panel"><p className="distribution-caption">Load flights to see metric distributions.</p></section>
  const minimum = bins[0].start
  const maximum = bins[bins.length - 1].end
  const peak = Math.max(...bins.map((bin) => bin.count))
  const selected = pilots.find((pilot) => pilot.pilot === selectedName)
  const selectedValue = selected ? metricValue(selected, metric) : null
  const xFor = (value: number) => 50 + (value - minimum) / (maximum - minimum) * 700
  const selectedX = selectedValue === null ? null : xFor(selectedValue)
  const format = (value: number) => `${value.toFixed(metric === 'averageClimb' ? 2 : 1)} ${definition.unit}`

  return (
    <section className="panel distribution-panel" aria-label="Pilot metric distributions">
      <div className="panel-heading"><div><span className="eyebrow">COMPARE THE FIELD</span><h2>{definition.label} distribution</h2><p className="panel-subtitle">Each pilot contributes one value. Click a name below to mark their position.</p></div></div>
      <div className="distribution-controls">
        <div className="metric-buttons" aria-label="Distribution metric">{distributionMetrics.map((item) => <button key={item.key} type="button" aria-pressed={metric === item.key} onClick={() => { setHoveredBin(null); onMetric(item.key) }}>{item.label}</button>)}</div>
        <div className="metric-buttons" aria-label="Pilot sort direction"><button type="button" aria-pressed={ascending} onClick={() => onDirection(true)}>Ascending</button><button type="button" aria-pressed={!ascending} onClick={() => onDirection(false)}>Descending</button></div>
      </div>
      <svg className="distribution-chart" viewBox="0 0 800 240" role="img" aria-label={`${definition.label} histogram: ${bins.map((bin) => `${format(bin.start)} to ${format(bin.end)}: ${bin.count} pilots`).join('; ')}${selected ? `. ${selected.pilot}: ${format(selectedValue!)}` : ''}`}>
        <text x="50" y="18">PILOTS PER BIN</text>
        {bins.map((bin, index) => {
          const x = xFor(bin.start)
          const width = 700 / bins.length
          const height = bin.count / peak * 150
          return <g key={index} onMouseEnter={() => setHoveredBin(index)} onMouseLeave={() => setHoveredBin(null)}>
            <rect x={x + 2} y={190 - height} width={width - 4} height={height} rx="3" fill="var(--accent)" opacity=".85" />
            <text x={x + width / 2} y={182 - height} textAnchor="middle">{bin.count}</text>
            <title>{format(bin.start)}–{format(bin.end)}: {bin.count} pilots</title>
          </g>
        })}
        <line x1="50" x2="750" y1="190" y2="190" stroke="var(--muted)" />
        <text x="50" y="214">{format(minimum)}</text><text x="750" y="214" textAnchor="end">{format(maximum)}</text>
        {selectedX !== null && <g><line x1={selectedX} x2={selectedX} y1="30" y2="190" stroke="var(--gold)" strokeWidth="3" strokeDasharray="5 4" /><circle cx={selectedX} cy="190" r="5" fill="var(--gold)" /></g>}
      </svg>
      <p className="distribution-caption" aria-live="polite">{selected ? `${selected.pilot}: ${format(selectedValue!)} · ${values.filter((value) => value < selectedValue!).length} of ${values.length} pilots have a lower value.` : 'Select a pilot name to highlight their metric value.'}{hoveredBin !== null && bins[hoveredBin] ? ` Bin: ${format(bins[hoveredBin].start)}–${format(bins[hoveredBin].end)}, ${bins[hoveredBin].count} pilots.` : ''}</p>
    </section>
  )
}
