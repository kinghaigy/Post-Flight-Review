import { describe, expect, it } from 'vitest'
import { analyzeFlight } from './analyze'
import { buildPimpMatrix, clusterThermals } from './cluster'
import { parseIgc } from './igc'
import { defaultSettings, type Flight, type Thermal } from './types'

function igcRecord(time: string, latitude: string, longitude: string, pressure = '00000', gps = '01234') {
  return `B${time}${latitude}N${longitude}EA${pressure}${gps}`
}

function encodedCoordinate(value: number, degreeDigits: number) {
  const degrees = Math.floor(value)
  const minutes = Math.round((value - degrees) * 60_000)
  return `${String(degrees).padStart(degreeDigits, '0')}${String(minutes).padStart(5, '0')}`
}

function makeThermal(id: string, pilot: string, start: number, latitude = 45): Thermal {
  return {
    id,
    flightId: `${pilot}-flight`,
    pilot,
    date: '2025-06-01',
    start,
    end: start + 60,
    entryLatitude: latitude,
    entryLongitude: 7,
    latitude,
    longitude: 7,
    peakClimb: 2,
    averageClimb: 1,
    centeringScore: 80,
  }
}

function thermalFlight(pilot: string): Flight {
  const fixes = Array.from({ length: 180 }, (_, index) => {
    const angle = index * Math.PI / 9
    return {
      time: index,
      latitude: 45 + Math.cos(angle) * 0.0004,
      longitude: 7 + Math.sin(angle) * 0.0004,
      altitude: index < 100 ? index : 100 + (index - 100) * 0.2,
      gpsAltitude: 0,
      pressureAltitude: 0,
      dt: 1,
      groundSpeed: 8,
      bearing: (index * 20 + 360) % 360,
      turnRate: 20,
      climbRate: index < 100 ? 1 : 0.2,
    }
  })
  return { id: pilot, fileName: `${pilot}.igc`, pilot, date: '2025-06-01', fixes }
}

describe('IGC parser', () => {
  it('reads pilot/date, falls back to GPS altitude, and derives track metrics', () => {
    const latitude = encodedCoordinate(45, 2)
    const lines = [
      'HFDTE010625',
      'HFPLTPILOTINCHARGE: Test Pilot',
      ...[0, 1, 2].map((second) => {
        const time = `1200${String(second).padStart(2, '0')}`
        const longitude = encodedCoordinate(7 + second * 0.00003, 3)
        return igcRecord(time, latitude, longitude)
      }),
    ]

    const flight = parseIgc(lines.join('\n'), 'fallback-name.igc')
    expect(flight.pilot).toBe('Test Pilot')
    expect(flight.date).toBe('2025-06-01')
    expect(flight.fixes[0].altitude).toBe(1234)
    expect(flight.fixes[1].groundSpeed).toBeGreaterThan(1)
    expect(Number.isFinite(flight.fixes[1].bearing)).toBe(true)
  })

  it('uses the filename when the pilot header is missing', () => {
    const longitude = encodedCoordinate(7, 3)
    const latitude = encodedCoordinate(45, 2)
    const content = [
      igcRecord('120000', latitude, longitude),
      igcRecord('120001', latitude, encodedCoordinate(7.00003, 3)),
    ].join('\n')
    expect(parseIgc(content, 'pilot-flight.igc').pilot).toBe('pilot flight')
  })

  it('uses the IGC filename when the pilot header is blank', () => {
    const longitude = encodedCoordinate(7, 3)
    const latitude = encodedCoordinate(45, 2)
    const content = [
      'HFPLTPILOTINCHARGE:   ',
      igcRecord('120000', latitude, longitude),
      igcRecord('120001', latitude, encodedCoordinate(7.00003, 3)),
    ].join('\n')
    expect(parseIgc(content, 'tracks/pilot-flight.igc').pilot).toBe('pilot flight')
  })

  it.each(['HFPLTPILOT', 'HFPLTPILOTINCHARGE', 'HFPLT', 'HOPLTPILOT', 'HPPLTPILOT'])('reads a nonempty %s header before falling back to the filename', (header) => {
    const latitude = encodedCoordinate(45, 2)
    const content = [
      'HFPLTPILOTINCHARGE: ',
      `${header}: Sample Pilot`,
      igcRecord('120000', latitude, encodedCoordinate(7, 3)),
      igcRecord('120001', latitude, encodedCoordinate(7.00003, 3)),
    ].join('\n')
    expect(parseIgc(content, 'fallback.igc').pilot).toBe('Sample Pilot')
  })

  it('uses real variable fix intervals for speed and climb rate', () => {
    const latitude = encodedCoordinate(45, 2)
    const content = [
      igcRecord('120000', latitude, encodedCoordinate(7, 3), '01000', '01000'),
      igcRecord('120002', latitude, encodedCoordinate(7.00006, 3), '01004', '01004'),
      igcRecord('120005', latitude, encodedCoordinate(7.00015, 3), '01010', '01010'),
    ].join('\n')
    const flight = parseIgc(content, 'variable-intervals.igc')
    expect(flight.fixes.map((fix) => fix.dt)).toEqual([2, 3, 0])
    expect(flight.fixes.map((fix) => fix.climbRate)).toEqual([2, 2, 2])
  })

  it('accepts signed pressure altitudes', () => {
    const latitude = encodedCoordinate(45, 2)
    const content = [
      igcRecord('120000', latitude, encodedCoordinate(7, 3), '-0020', '00100'),
      igcRecord('120001', latitude, encodedCoordinate(7.00003, 3), '-0019', '00101'),
    ].join('\n')
    expect(parseIgc(content, 'below-sea-level.igc').fixes[0].altitude).toBe(-20)
  })
})

describe('flight analysis and thermal attribution', () => {
  it('segments a circling climb and keeps phase durations normalized', () => {
    const analysis = analyzeFlight(thermalFlight('Pilot A'), defaultSettings)
    expect(analysis.thermals.length).toBeGreaterThan(0)
    expect(analysis.percentages.climbing).toBeGreaterThan(0)
    expect(analysis.percentages.topping).toBeGreaterThan(0)
    expect(Object.values(analysis.percentages).reduce((sum, value) => sum + value, 0)).toBeCloseTo(100)
    expect(analysis.thermals[0].centeringScore).toBeGreaterThanOrEqual(0)
    expect(analysis.thermals[0].centeringScore).toBeLessThanOrEqual(100)
  })

  it('recognizes a sustained positive climb even without circling', () => {
    const flight = thermalFlight('Straight climber')
    flight.fixes.forEach((fix, index) => {
      fix.turnRate = 0
      fix.climbRate = 0.7
      fix.altitude = index * 0.7
    })
    expect(analyzeFlight(flight, defaultSettings).thermals.length).toBeGreaterThan(0)
  })

  it('credits all timely chargers and each charger for late joins', () => {
    const analyses = ['A', 'B', 'C'].map((pilot, index) => ({
      flight: { id: pilot, fileName: `${pilot}.igc`, pilot, date: '2025-06-01', fixes: [] },
      thermals: [makeThermal(`${pilot}-thermal`, pilot, index === 0 ? 0 : index === 1 ? 10 : 50)],
      durations: { gliding: 1, searching: 0, climbing: 0, topping: 0 },
      percentages: { gliding: 100, searching: 0, climbing: 0, topping: 0 },
      averageClimb: 0,
      centeringScore: 0,
      duration: 1,
    }))
    const clusters = clusterThermals(analyses, defaultSettings)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].chargers).toEqual(['A', 'B'])
    expect(clusters[0].pimps).toEqual(['C'])
    expect(buildPimpMatrix(clusters, ['A', 'B', 'C'])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [1, 1, 0],
    ])
  })

  it('keeps distant or different-day thermals in separate clusters', () => {
    const first = makeThermal('first', 'A', 0)
    const later = makeThermal('later', 'B', 7200)
    const otherDay = { ...makeThermal('other-day', 'C', 30), date: '2025-06-02' }
    const analyses = [first, later, otherDay].map((thermal) => ({
      flight: { id: thermal.flightId, fileName: `${thermal.pilot}.igc`, pilot: thermal.pilot, date: thermal.date, fixes: [] },
      thermals: [thermal],
      durations: { gliding: 1, searching: 0, climbing: 0, topping: 0 },
      percentages: { gliding: 100, searching: 0, climbing: 0, topping: 0 },
      averageClimb: 0,
      centeringScore: 0,
      duration: 1,
    }))
    expect(clusterThermals(analyses, defaultSettings)).toHaveLength(3)
  })
})
