import type { AnalysisSettings, Fix, Flight, FlightAnalysis, FlightPhase, Thermal } from './types'

const phases: FlightPhase[] = ['gliding', 'searching', 'climbing', 'topping']

function rollingAverage(fixes: Fix[], index: number, window: number): number {
  const start = fixes[index].time - window
  let weighted = 0
  let seconds = 0
  for (let cursor = index; cursor >= 0 && fixes[cursor].time >= start; cursor -= 1) {
    const duration = Math.min(fixes[cursor].dt, fixes[cursor].time - start || fixes[cursor].dt)
    weighted += fixes[cursor].climbRate * duration
    seconds += duration
  }
  return seconds > 0 ? weighted / seconds : fixes[index].climbRate
}

function findThermalRanges(fixes: Fix[], settings: AnalysisSettings): Array<[number, number]> {
  const circling = fixes.map((fix, index) => {
    const start = fix.time - Math.max(settings.rollingClimbWindow, 20)
    let turn = 0
    let climb = 0
    let duration = 0
    for (let cursor = index; cursor >= 0 && fixes[cursor].time >= start; cursor -= 1) {
      const dt = fixes[cursor].dt
      turn += fixes[cursor].turnRate * dt
      climb += fixes[cursor].climbRate * dt
      duration += dt
    }
    const averageClimb = climb / duration
    return duration >= 15 && (Math.abs(turn) >= 240 || averageClimb >= 0.5) && averageClimb >= 0.15
  })

  const ranges: Array<[number, number]> = []
  let start = -1
  let last = -1
  for (let index = 0; index <= circling.length; index += 1) {
    if (circling[index]) {
      if (start < 0) start = index
      last = index
    } else if (start >= 0 && (index === circling.length || fixes[index].time - fixes[last].time > 12)) {
      if (fixes[last].time - fixes[start].time >= 30) {
        const peak = Math.max(...fixes.slice(start, last + 1).map((_, offset) =>
          rollingAverage(fixes, start + offset, settings.rollingClimbWindow)))
        if (peak >= 0.2) ranges.push([start, last])
      }
      start = -1
      last = -1
    }
  }
  return ranges
}

// A pilot who keeps circling without much sink after a climb is still waiting on top, not gliding.
function markWaiting(fixes: Fix[], end: number, limit: number): number {
  let last = end
  for (let index = end + 1; index < limit; index += 1) {
    let turn = 0
    let climb = 0
    let duration = 0
    for (let cursor = index; cursor >= 0 && fixes[cursor].time >= fixes[index].time - 20; cursor -= 1) {
      turn += fixes[cursor].turnRate * fixes[cursor].dt
      climb += fixes[cursor].climbRate * fixes[cursor].dt
      duration += fixes[cursor].dt
    }
    if (Math.abs(turn) < 180 || climb / duration < -0.5) break
    fixes[index].phase = 'topping'
    last = index
  }
  return last
}

export function analyzeFlight(flight: Flight, settings: AnalysisSettings): FlightAnalysis {
  const fixes = flight.fixes.map((fix) => ({ ...fix, phase: 'gliding' as FlightPhase }))
  const ranges = findThermalRanges(fixes, settings)
  const thermals: Thermal[] = []
  let previousThermalEnd = fixes[0].time
  let climbWeighted = 0
  let climbSeconds = 0
  let centeringWeighted = 0
  let centeringSeconds = 0

  for (const [rangeIndex, [start, end]] of ranges.entries()) {
    const rates = fixes.slice(start, end + 1).map((_, offset) =>
      rollingAverage(fixes, start + offset, settings.rollingClimbWindow))
    const peakClimb = Math.max(...rates)
    const peakOffset = rates.indexOf(peakClimb)
    const steadyOffset = rates.findIndex((rate, offset) =>
      offset >= 0 && rate >= peakClimb * settings.steadyClimbThreshold / 100)
    let toppingOffset = rates.findIndex((rate, offset) =>
      offset > peakOffset && rate < peakClimb * settings.weakLiftThreshold / 100)
    if (toppingOffset < 0) toppingOffset = rates.length
    const steadyStart = start + Math.min(steadyOffset < 0 ? 0 : steadyOffset, toppingOffset)
    const steadyTime = fixes[steadyStart].time

    let searchStart = start
    const searchWindow = Math.max(1, settings.searchTriggerWindow)
    for (let index = start - 1; index >= 0 && fixes[index].time > previousThermalEnd; index -= 1) {
      if (fixes[index].time < steadyTime - 180) break
      const earlier = fixes.findIndex((fix) => fix.time >= fixes[index].time - searchWindow)
      if (earlier >= 0 && fixes[earlier].time >= previousThermalEnd
        && fixes[index].altitude - fixes[earlier].altitude >= 0) searchStart = index
    }
    for (let index = searchStart; index < steadyStart; index += 1) fixes[index].phase = 'searching'
    for (let index = steadyStart; index <= end; index += 1) {
      fixes[index].phase = index >= start + toppingOffset ? 'topping' : 'climbing'
    }
    const intervalSeconds = fixes.slice(start, end + 1).reduce((sum, fix) => sum + fix.dt, 0)
    const averageClimb = fixes.slice(start, end + 1).reduce((sum, fix) => sum + fix.climbRate * fix.dt, 0) / intervalSeconds
    const centeringRates = fixes.slice(start, end + 1).map((_, offset) =>
      rollingAverage(fixes, start + offset, settings.centeringWindow))
    const amplitude = Math.max(...centeringRates) - Math.min(...centeringRates)
    const centeringScore = Math.max(0, Math.min(100, 100 / (1 + amplitude / Math.max(Math.abs(averageClimb), 0.1))))
    climbWeighted += averageClimb * intervalSeconds
    climbSeconds += intervalSeconds
    centeringWeighted += centeringScore * intervalSeconds
    centeringSeconds += intervalSeconds

    const entry = fixes.slice(start, Math.min(end + 1, start + Math.max(1, Math.ceil(20 / fixes[start].dt))))
    thermals.push({
      id: `${flight.id}-thermal-${thermals.length + 1}`,
      flightId: flight.id,
      pilot: flight.pilot,
      date: flight.date,
      start: fixes[start].time,
      end: fixes[end].time,
      entryLatitude: entry.reduce((sum, fix) => sum + fix.latitude, 0) / entry.length,
      entryLongitude: entry.reduce((sum, fix) => sum + fix.longitude, 0) / entry.length,
      latitude: fixes.slice(start, end + 1).reduce((sum, fix) => sum + fix.latitude, 0) / (end - start + 1),
      longitude: fixes.slice(start, end + 1).reduce((sum, fix) => sum + fix.longitude, 0) / (end - start + 1),
      peakClimb,
      averageClimb,
      centeringScore,
    })
    previousThermalEnd = fixes[markWaiting(fixes, end, ranges[rangeIndex + 1]?.[0] ?? fixes.length)].time
  }

  const durations = Object.fromEntries(phases.map((phase) => [phase, 0])) as Record<FlightPhase, number>
  for (const fix of fixes) durations[fix.phase!] += fix.dt
  const duration = Object.values(durations).reduce((sum, seconds) => sum + seconds, 0)
  const percentages = Object.fromEntries(phases.map((phase) =>
    [phase, duration ? durations[phase] / duration * 100 : 0])) as Record<FlightPhase, number>

  return {
    flight: { ...flight, fixes },
    thermals,
    durations,
    percentages,
    averageClimb: climbSeconds ? climbWeighted / climbSeconds : 0,
    centeringScore: centeringSeconds ? centeringWeighted / centeringSeconds : 0,
    duration,
  }
}
