import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import MetricDistribution from './MetricDistribution'
import { distributionBins, metricValue, type DistributionPilot } from '../engine/distribution'

const pilot: DistributionPilot = {
  pilot: 'Pilot A',
  percentages: { gliding: 25, searching: 15, climbing: 50, topping: 10 },
  averageClimb: 1.25,
  centeringScore: 80,
  duration: 3600,
}

describe('metric distributions', () => {
  it('includes every pilot exactly once, including the maximum and duplicate values', () => {
    expect(distributionBins([0, 0, 50, 100])).toEqual([
      { start: 0, end: 50, count: 2 },
      { start: 50, end: 100, count: 2 },
    ])
    expect(distributionBins([-2, -1, 0, 1]).reduce((sum, bin) => sum + bin.count, 0)).toBe(4)
  })

  it('centers a single-valued field in a finite bin and handles no pilots', () => {
    expect(distributionBins([80, 80])).toEqual([{ start: 79.5, end: 80.5, count: 2 }])
    expect(distributionBins([])).toEqual([])
  })

  it('uses phase percentages and converts flight duration to displayed minutes', () => {
    expect(metricValue(pilot, 'climbing')).toBe(50)
    expect(metricValue(pilot, 'averageClimb')).toBe(1.25)
    expect(metricValue(pilot, 'centeringScore')).toBe(80)
    expect(metricValue(pilot, 'duration')).toBe(60)
  })

  it('marks the selected pilot and describes their lower-valued peers', () => {
    const markup = renderToStaticMarkup(<MetricDistribution pilots={[pilot, { ...pilot, pilot: 'Pilot B', averageClimb: 0.5 }]} metric="averageClimb" selectedName="Pilot A" ascending={false} onMetric={() => {}} onDirection={() => {}} />)
    expect(markup).toContain('Pilot A: 1.25 m/s')
    expect(markup).toContain('1 of 2 pilots have a lower value.')
    expect(markup).toContain('stroke-dasharray="5 4"')
    expect(markup).toContain('aria-label="Pilot sort direction"')
  })
})
