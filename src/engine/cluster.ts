import type { AnalysisSettings, Fix, FlightAnalysis, Thermal } from './types'

export interface ThermalJoin {
  pilot: string
  time: number
  latitude: number
  longitude: number
  finder: boolean
}

export interface ThermalCluster {
  id: string
  date: string
  latitude: number
  longitude: number
  start: number
  end: number
  thermals: Thermal[]
  /** One entry per pilot, in the order they first started climbing here. */
  joins: ThermalJoin[]
  chargers: string[]
  pimps: string[]
  peakClimb: number
}

export interface PilotRanking {
  pilot: string
  found: number
  solo: number
  shared: number
  joined: number
  pimped: number
}

export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = Math.PI / 180
  const latitudeDelta = (b.latitude - a.latitude) * radians
  const longitudeDelta = (b.longitude - a.longitude) * radians
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(longitudeDelta / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

export function clusterThermals(analyses: FlightAnalysis[], settings: AnalysisSettings): ThermalCluster[] {
  const climbs = analyses.flatMap(({ flight, thermals }) => {
    const [lowest, highest] = flight.fixes.reduce(([low, high], fix) =>
      [Math.min(low, fix.altitude), Math.max(high, fix.altitude)], [Infinity, -Infinity])
    // Half the band either side of the joining pilot's height.
    const heightTolerance = (highest - lowest) * settings.heightBand / 100 / 2
    return thermals.flatMap((thermal) => {
      const first = flight.fixes.findIndex((fix) =>
        fix.phase === 'climbing' && fix.time >= thermal.start && fix.time <= thermal.end)
      if (first < 0) return []
      // The climb plus the weak lift on top of it, including any waiting after the thermal.
      const after = flight.fixes.findIndex((fix, index) => index > first
        && (fix.phase !== 'climbing' && fix.phase !== 'topping'
          || fix.time > thermal.end && fix.phase !== 'topping'))
      return [{ thermal, heightTolerance, fixes: flight.fixes.slice(first, after < 0 ? undefined : after) }]
    })
  }).sort((a, b) => a.fixes[0].time - b.fixes[0].time || a.thermal.pilot.localeCompare(b.thermal.pilot))
  const clusters: ThermalCluster[] = []
  const processed: Array<{ fixes: Fix[]; cluster: ThermalCluster }> = []
  for (const { thermal, fixes, heightTolerance } of climbs) {
    const entry = fixes[0]
    // Link to whoever is already climbing or waiting on top here, so a chain of pilots counts as one thermal.
    let cluster: ThermalCluster | undefined
    let nearest = settings.clusterRadius
    for (const other of processed) {
      if (other.cluster.date !== thermal.date
        || other.fixes[other.fixes.length - 1].time < entry.time - settings.thermalSearchTime) continue
      for (const fix of other.fixes) {
        if (fix.time < entry.time - settings.thermalSearchTime || fix.time > entry.time
          || Math.abs(fix.altitude - entry.altitude) > heightTolerance) continue
        const distance = distanceMeters(entry, fix)
        if (distance <= nearest) {
          nearest = distance
          cluster = other.cluster
        }
      }
    }
    if (cluster) {
      cluster.thermals.push(thermal)
      cluster.start = Math.min(cluster.start, thermal.start)
      cluster.end = Math.max(cluster.end, thermal.end)
      cluster.latitude = cluster.thermals.reduce((sum, item) => sum + item.latitude, 0) / cluster.thermals.length
      cluster.longitude = cluster.thermals.reduce((sum, item) => sum + item.longitude, 0) / cluster.thermals.length
      cluster.peakClimb = Math.max(cluster.peakClimb, thermal.peakClimb)
    } else {
      cluster = {
        id: `cluster-${clusters.length + 1}`,
        date: thermal.date,
        latitude: thermal.latitude,
        longitude: thermal.longitude,
        start: thermal.start,
        end: thermal.end,
        thermals: [thermal],
        joins: [],
        chargers: [],
        pimps: [],
        peakClimb: thermal.peakClimb,
      }
      clusters.push(cluster)
    }
    if (!cluster.joins.some((join) => join.pilot === thermal.pilot)) {
      cluster.joins.push({
        pilot: thermal.pilot,
        time: entry.time,
        latitude: entry.latitude,
        longitude: entry.longitude,
        finder: !cluster.joins.length || entry.time <= cluster.joins[0].time + settings.chargerWindow,
      })
    }
    processed.push({ fixes, cluster })
  }

  for (const cluster of clusters) {
    cluster.chargers = cluster.joins.filter((join) => join.finder).map((join) => join.pilot)
    cluster.pimps = cluster.joins.filter((join) => !join.finder).map((join) => join.pilot)
    cluster.thermals.forEach((thermal) => {
      thermal.chargers = cluster.chargers
      thermal.pimps = cluster.pimps
      thermal.charger = cluster.chargers.includes(thermal.pilot)
    })
  }
  return clusters
}

export function rankPilots(analyses: FlightAnalysis[], clusters: ThermalCluster[]): PilotRanking[] {
  const stats = new Map<string, PilotRanking>()
  const get = (pilot: string) => {
    if (!stats.has(pilot)) stats.set(pilot, { pilot, found: 0, solo: 0, shared: 0, joined: 0, pimped: 0 })
    return stats.get(pilot)!
  }
  analyses.forEach(({ flight }) => get(flight.pilot))
  for (const cluster of clusters) {
    cluster.chargers.forEach((pilot) => {
      const ranking = get(pilot)
      ranking.found += 1
      if (cluster.joins.length === 1) ranking.solo += 1
      else ranking.shared += 1
    })
    cluster.pimps.forEach((pilot) => {
      const ranking = get(pilot)
      ranking.joined += 1
      ranking.pimped += cluster.chargers.length
    })
  }
  return [...stats.values()].sort((a, b) => b.found - a.found || b.pimped - a.pimped || a.pilot.localeCompare(b.pilot))
}
