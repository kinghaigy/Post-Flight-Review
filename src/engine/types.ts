export type FlightPhase = 'gliding' | 'searching' | 'climbing' | 'topping'

export interface Fix {
  time: number
  latitude: number
  longitude: number
  altitude: number
  gpsAltitude: number
  pressureAltitude: number
  dt: number
  groundSpeed: number
  bearing: number
  turnRate: number
  climbRate: number
  phase?: FlightPhase
}

export interface Flight {
  id: string
  fileName: string
  pilot: string
  date: string
  fixes: Fix[]
}

export interface Thermal {
  id: string
  flightId: string
  pilot: string
  date: string
  start: number
  end: number
  entryLatitude: number
  entryLongitude: number
  latitude: number
  longitude: number
  peakClimb: number
  averageClimb: number
  centeringScore: number
  charger?: boolean
  chargers?: string[]
  pimps?: string[]
}

export interface FlightAnalysis {
  flight: Flight
  thermals: Thermal[]
  durations: Record<FlightPhase, number>
  percentages: Record<FlightPhase, number>
  averageClimb: number
  centeringScore: number
  duration: number
}

export interface AnalysisSettings {
  searchTriggerWindow: number
  rollingClimbWindow: number
  steadyClimbThreshold: number
  weakLiftThreshold: number
  clusterRadius: number
  chargerWindow: number
  centeringWindow: number
}

export const defaultSettings: AnalysisSettings = {
  searchTriggerWindow: 5,
  rollingClimbWindow: 30,
  steadyClimbThreshold: 50,
  weakLiftThreshold: 70,
  clusterRadius: 500,
  chargerWindow: 20,
  centeringWindow: 30,
}

export const phaseLabels: Record<FlightPhase, string> = {
  gliding: 'Gliding',
  searching: 'Searching',
  climbing: 'Steady climbing',
  topping: 'Weak lift / top',
}

export const phaseColors: Record<FlightPhase, string> = {
  gliding: '#8492a6',
  searching: '#e2ae56',
  climbing: '#57c99b',
  topping: '#e87979',
}
