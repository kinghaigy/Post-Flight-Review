import type { AnalysisSettings, FlightAnalysis, Thermal } from './types'

export interface ThermalCluster {
  id: string
  date: string
  latitude: number
  longitude: number
  start: number
  end: number
  thermals: Thermal[]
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
  const thermals = analyses.flatMap((analysis) => analysis.thermals)
    .sort((a, b) => a.start - b.start)
  const clusters: ThermalCluster[] = []
  for (const thermal of thermals) {
    const cluster = clusters.find((candidate) =>
      candidate.date === thermal.date
      && distanceMeters(candidate, thermal) <= settings.clusterRadius
      && candidate.thermals.some((existing) =>
        thermal.start <= existing.end && thermal.end >= existing.start
        || Math.abs(thermal.start - existing.start) <= 600))
    if (cluster) {
      cluster.thermals.push(thermal)
      cluster.start = Math.min(cluster.start, thermal.start)
      cluster.end = Math.max(cluster.end, thermal.end)
      cluster.latitude = cluster.thermals.reduce((sum, item) => sum + item.latitude, 0) / cluster.thermals.length
      cluster.longitude = cluster.thermals.reduce((sum, item) => sum + item.longitude, 0) / cluster.thermals.length
      cluster.peakClimb = Math.max(cluster.peakClimb, thermal.peakClimb)
    } else {
      clusters.push({
        id: `cluster-${clusters.length + 1}`,
        date: thermal.date,
        latitude: thermal.latitude,
        longitude: thermal.longitude,
        start: thermal.start,
        end: thermal.end,
        thermals: [thermal],
        chargers: [],
        pimps: [],
        peakClimb: thermal.peakClimb,
      })
    }
  }

  for (const cluster of clusters) {
    const firstEntry = Math.min(...cluster.thermals.map((thermal) => thermal.start))
    const participants = cluster.thermals
      .sort((a, b) => a.start - b.start)
    cluster.chargers = [...new Set(participants
      .filter((thermal) => thermal.start <= firstEntry + settings.chargerWindow)
      .map((thermal) => thermal.pilot))]
    cluster.pimps = [...new Set(participants
      .filter((thermal) => thermal.start > firstEntry + settings.chargerWindow)
      .map((thermal) => thermal.pilot))]
    participants.forEach((thermal) => {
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
      if (new Set(cluster.thermals.map((thermal) => thermal.pilot)).size === 1) ranking.solo += 1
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

export function buildPimpMatrix(clusters: ThermalCluster[], pilots: string[]): number[][] {
  return pilots.map((pimp) => pilots.map((charger) =>
    clusters.reduce((count, cluster) => count + (cluster.pimps.includes(pimp) && cluster.chargers.includes(charger) ? 1 : 0), 0)))
}
