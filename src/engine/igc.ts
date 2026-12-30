import type { Fix, Flight } from './types'

const earthRadius = 6_371_000

function coordinate(raw: string, hemisphere: string): number {
  const degreesDigits = raw.length === 7 ? 2 : 3
  const degrees = Number(raw.slice(0, degreesDigits))
  const minutes = Number(raw.slice(degreesDigits)) / 1000
  const value = degrees + minutes / 60
  return hemisphere === 'S' || hemisphere === 'W' ? -value : value
}

function altitude(raw: string): number | undefined {
  if (!/^-?\d{5}$/.test(raw)) return undefined
  const value = Number(raw)
  return value === 99999 ? undefined : value
}

function distanceAndBearing(a: Fix, b: Fix): { distance: number; bearing: number } {
  const radians = Math.PI / 180
  const latitude1 = a.latitude * radians
  const latitude2 = b.latitude * radians
  const latitudeDelta = (b.latitude - a.latitude) * radians
  const longitudeDelta = (b.longitude - a.longitude) * radians
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2
  const distance = earthRadius * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  const y = Math.sin(longitudeDelta) * Math.cos(latitude2)
  const x = Math.cos(latitude1) * Math.sin(latitude2)
    - Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta)
  return { distance, bearing: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 }
}

function dateFromHeader(header: string): string {
  const match = header.match(/HFDTE(?::)?(\d{2})(\d{2})(\d{2})/i)
  if (!match) return ''
  const [, day, month, shortYear] = match
  const year = Number(shortYear) >= 80 ? 1900 + Number(shortYear) : 2000 + Number(shortYear)
  return `${year}-${month}-${day}`
}

export function parseIgc(contents: string, fileName: string): Flight {
  const lines = contents.replace(/^\uFEFF/, '').split(/\r?\n/)
  const date = dateFromHeader(lines.find((line) => /^HFDTE/i.test(line)) ?? '')
  const pilotHeader = lines.find((line) => /^HFPLT(?:PILOTINCHARGE)?\s*:/i.test(line))
  const pilot = pilotHeader?.slice(pilotHeader.indexOf(':') + 1).trim()
    || fileName.replace(/\.igc$/i, '').replace(/[_-]+/g, ' ')

  const rawFixes: Fix[] = []
  let previousSeconds = -1
  for (const line of lines) {
    if (!line.startsWith('B') || line.length < 35 || line[24] === 'V') continue
    const timeMatch = line.slice(1, 7).match(/^(\d{2})(\d{2})(\d{2})$/)
    if (!timeMatch) continue
    const [, hours, minutes, seconds] = timeMatch
    let timestamp = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
    if (previousSeconds >= 0 && timestamp < previousSeconds - 12 * 3600) timestamp += 86_400
    previousSeconds = timestamp

    const pressureAltitude = altitude(line.slice(25, 30)) ?? 0
    const gpsAltitude = altitude(line.slice(30, 35)) ?? 0
    rawFixes.push({
      time: timestamp,
      latitude: coordinate(line.slice(7, 14), line[14]),
      longitude: coordinate(line.slice(15, 23), line[23]),
      altitude: pressureAltitude !== 0 ? pressureAltitude : gpsAltitude,
      gpsAltitude,
      pressureAltitude,
      dt: 1,
      groundSpeed: 0,
      bearing: 0,
      turnRate: 0,
      climbRate: 0,
    })
  }

  if (rawFixes.length < 2) {
    throw new Error(`${fileName}: no usable IGC fixes found`)
  }

  const fixes = rawFixes.filter((fix, index) => index === 0 || fix.time > rawFixes[index - 1].time)
  for (let index = 0; index < fixes.length; index += 1) {
    const fix = fixes[index]
    const previous = fixes[index - 1]
    const next = fixes[index + 1]
    fix.dt = next ? Math.max(0.1, next.time - fix.time) : Math.max(0.1, fix.time - previous.time)
    if (!previous) continue
    const { distance, bearing } = distanceAndBearing(previous, fix)
    fix.groundSpeed = distance / (fix.time - previous.time)
    fix.bearing = bearing
    let headingDelta = bearing - previous.bearing
    if (headingDelta > 180) headingDelta -= 360
    if (headingDelta < -180) headingDelta += 360
    fix.turnRate = headingDelta / (fix.time - previous.time)
    fix.climbRate = (fix.altitude - previous.altitude) / (fix.time - previous.time)
  }

  let firstMoving = fixes.findIndex((fix) => fix.groundSpeed >= 1.2)
  if (firstMoving < 0) firstMoving = 0
  let lastMoving = fixes.length - 1
  while (lastMoving > firstMoving && fixes[lastMoving].groundSpeed < 1.2) lastMoving -= 1
  const trimmed = fixes.slice(Math.max(0, firstMoving - 1), lastMoving + 1)
  if (trimmed.length < 2) throw new Error(`${fileName}: flight is too short after stationary periods are trimmed`)

  return {
    id: `${fileName}-${trimmed[0].time}`,
    fileName,
    pilot,
    date,
    fixes: trimmed,
  }
}
