import { Canvas } from '@react-three/fiber'
import { Grid, Line, OrbitControls } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CanvasTexture } from 'three'
import type { ThermalCluster } from '../engine/cluster'
import type { FlightAnalysis } from '../engine/types'

const pilotColors = ['#f0b34c', '#59b997', '#77a9fa', '#e87979', '#bd91e8', '#55c6cf', '#ef8cbb']

function PilotLabel({
  name,
  charger,
  position,
}: {
  name: string
  charger: boolean
  position: [number, number, number]
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const context = canvas.getContext('2d')
    if (context) {
      context.fillStyle = '#14211de8'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.fillStyle = charger ? '#f0c66f' : '#e5eee7'
      context.font = '600 30px sans-serif'
      context.fillText(`${charger ? '★ ' : ''}${name}`, 12, 42, 230)
    }
    return new CanvasTexture(canvas)
  }, [charger, name])
  useEffect(() => () => texture.dispose(), [texture])
  return (
    <sprite position={position} scale={[6, 1.5, 1]}>
      <spriteMaterial map={texture} transparent depthWrite={false} />
    </sprite>
  )
}

function timeOfDay(timestamp: number): string {
  return new Date(timestamp * 1000).toISOString().slice(11, 19)
}

function ReplayScene({
  cluster,
  analyses,
  elapsed,
}: {
  cluster: ThermalCluster
  analyses: FlightAnalysis[]
  elapsed: number
}) {
  const paths = useMemo(() => cluster.thermals.flatMap((thermal) => {
    const flight = analyses.find((analysis) => analysis.flight.id === thermal.flightId)?.flight
    if (!flight) return []
    const fixes = flight.fixes.filter((fix) => fix.time >= thermal.start && fix.time <= thermal.end)
    if (!fixes.length) return []
    const points = fixes.map((fix) => [
      (fix.longitude - cluster.longitude) * 80_000,
      (fix.altitude - flight.fixes[0].altitude) / 80,
      (fix.latitude - cluster.latitude) * 111_000,
    ] as [number, number, number])
    const times = fixes.map((fix) => fix.time)
    const color = pilotColors[Math.max(0, cluster.thermals.findIndex((item) => item.pilot === thermal.pilot)) % pilotColors.length]
    return [{ thermal, points, times, color }]
  }), [analyses, cluster])

  return (
    <>
      <color attach="background" args={['#101917']} />
      <ambientLight intensity={1.4} />
      <directionalLight position={[5, 10, 4]} intensity={2} />
      <Grid args={[80, 80]} position={[0, -0.05, 0]} cellColor="#34443f" sectionColor="#68776d" fadeDistance={85} />
      <OrbitControls makeDefault minDistance={8} maxDistance={90} />
      {paths.map(({ thermal, points, times, color }) => {
        const active = elapsed >= thermal.start - cluster.start
        const currentTime = Math.min(thermal.end, cluster.start + elapsed)
        const progress = Math.max(0, Math.min(points.length - 1, (currentTime - thermal.start)
          / Math.max(1, thermal.end - thermal.start) * (points.length - 1)))
        const current = points[Math.floor(progress)]
        const trail = points.filter((_, index) => times[index] <= currentTime && times[index] >= currentTime - 60)
        return (
          <group key={thermal.id}>
            {active && trail.length > 1 && <Line points={trail} color={color} lineWidth={2} transparent opacity={0.6} />}
            {active && current && (
              <>
                <mesh position={current}>
                  <sphereGeometry args={[0.8, 18, 18]} />
                  <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.6} />
                </mesh>
                <PilotLabel name={thermal.pilot} charger={Boolean(thermal.charger)} position={[current[0], current[1] + 1.5, current[2]]} />
              </>
            )}
          </group>
        )
      })}
      <axesHelper args={[5]} />
    </>
  )
}

function ReplayModal({
  cluster,
  analyses,
  onClose,
}: {
  cluster: ThermalCluster
  analyses: FlightAnalysis[]
  onClose: () => void
}) {
  const duration = Math.max(1, cluster.end - cluster.start)
  const [elapsed, setElapsed] = useState(0)
  const [speed, setSpeed] = useState(20)
  const [playing, setPlaying] = useState(false)
  const lastFrame = useRef(0)
  const elapsedRef = useRef(0)
  useEffect(() => {
    if (!playing) return
    if (!lastFrame.current) lastFrame.current = Date.now()
    const timer = window.setInterval(() => {
      const now = Date.now()
      elapsedRef.current = Math.min(duration, elapsedRef.current + (now - lastFrame.current) / 1000 * speed)
      setElapsed(elapsedRef.current)
      if (elapsedRef.current >= duration) setPlaying(false)
      lastFrame.current = now
    }, 50)
    return () => window.clearInterval(timer)
  }, [duration, playing, speed])

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="replay-modal" role="dialog" aria-modal="true" aria-labelledby="replay-heading" onClick={(event) => event.stopPropagation()}>
        <header className="modal-heading">
          <div><span className="eyebrow">THERMAL REPLAY · {cluster.chargers.length} CHARGERS</span><h2 id="replay-heading">Shared lift, in motion</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close replay">×</button>
        </header>
        <div className="replay-stage">
          <Canvas camera={{ position: [24, 24, 28], fov: 48 }}>
            <ReplayScene cluster={cluster} analyses={analyses} elapsed={elapsed} />
          </Canvas>
          <div className="replay-legend"><span>★ Charger</span><span>○ Follower</span><span>Altitude ↑</span></div>
        </div>
        <div className="replay-controls">
          <div className="transport">
            <button className="primary-button" type="button" onClick={() => {
              if (elapsed >= duration) {
                elapsedRef.current = 0
                setElapsed(0)
              }
              lastFrame.current = Date.now()
              setPlaying(!playing)
            }}>{playing ? 'Pause' : elapsed >= duration ? 'Replay' : 'Play'}</button>
            <label className="speed-select">Speed
              <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
                {[5, 10, 20, 50].map((value) => <option key={value} value={value}>{value}×</option>)}
              </select>
            </label>
            <span className="mono">{timeOfDay(cluster.start + elapsed)}</span>
          </div>
          <input
            aria-label="Replay timeline"
            className="range-input"
            type="range"
            min={0}
            max={duration}
            step={1}
            value={Math.min(elapsed, duration)}
            onChange={(event) => {
              elapsedRef.current = Number(event.target.value)
              setElapsed(elapsedRef.current)
            }}
          />
          <div className="range-caption"><span>{timeOfDay(cluster.start)}</span><span>{timeOfDay(cluster.end)}</span></div>
        </div>
      </section>
    </div>
  )
}

export default ReplayModal
