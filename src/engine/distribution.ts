import { phaseLabels, type FlightPhase } from './types'

export type DistributionMetric = FlightPhase | 'averageClimb' | 'centeringScore' | 'duration'

export interface DistributionPilot {
  pilot: string
  percentages: Record<FlightPhase, number>
  averageClimb: number
  centeringScore: number
  duration: number
}

export const distributionMetrics: Array<{ key: DistributionMetric; label: string; unit: string }> = [
  { key: 'gliding', label: phaseLabels.gliding, unit: '%' },
  { key: 'searching', label: phaseLabels.searching, unit: '%' },
  { key: 'climbing', label: phaseLabels.climbing, unit: '%' },
  { key: 'topping', label: phaseLabels.topping, unit: '%' },
  { key: 'averageClimb', label: 'Average climb', unit: 'm/s' },
  { key: 'centeringScore', label: 'Centering', unit: '/ 100' },
  { key: 'duration', label: 'Flight time', unit: 'min' },
]

export function metricValue(pilot: DistributionPilot, metric: DistributionMetric): number {
  if (metric === 'averageClimb' || metric === 'centeringScore') return pilot[metric]
  if (metric === 'duration') return pilot.duration / 60
  return pilot.percentages[metric]
}

export function distributionBins(values: number[]) {
  if (!values.length) return []
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const count = minimum === maximum ? 1 : Math.min(10, Math.ceil(Math.sqrt(values.length)))
  const width = minimum === maximum ? 1 : (maximum - minimum) / count
  const bins = Array.from({ length: count }, (_, index) => ({
    start: minimum + index * width - (minimum === maximum ? 0.5 : 0),
    end: minimum + (index + 1) * width - (minimum === maximum ? 0.5 : 0),
    count: 0,
  }))
  values.forEach((value) => {
    bins[Math.min(count - 1, Math.floor((value - minimum) / width))].count += 1
  })
  return bins
}
