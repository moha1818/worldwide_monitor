import { useEffect, useMemo, useRef, useState } from 'react'
import { ColumnLayer, IconLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { TripsLayer } from '@deck.gl/geo-layers'
import { MapboxOverlay } from '@deck.gl/mapbox'
import maplibregl, { Map, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './App.css'
import { useWorldStore } from './store/useWorldStore'
import type { ContainerLocate, OdFlow, PortStat, VesselDetail, VesselUpdate } from './store/useWorldStore'

type VesselRender = {
  mmsi: number
  lat: number
  lon: number
  heading: number
  speed: number
  statusCode: number
}

const MAP_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {
    esriImagery: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
    },
    esriLabels: {
      type: 'raster',
      tiles: [
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#071626',
      },
    },
    {
      id: 'esri-imagery',
      type: 'raster',
      source: 'esriImagery',
      paint: {
        // soften land texture, make ocean/shorelines stand out
        'raster-saturation': -0.2,
        'raster-contrast': 0.15,
        'raster-brightness-min': 0.2,
        'raster-brightness-max': 0.92,
      },
    },
    {
      id: 'esri-labels',
      type: 'raster',
      source: 'esriLabels',
      paint: {
        'raster-opacity': 0.92,
      },
    },
  ],
}

const SHIP_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#f8fafc" d="M32 4l12 20v18l-12 18-12-18V24z"/><path fill="#ef4444" d="M32 12l6 10v15l-6 9-6-9V22z"/></svg>`
const SHIP_ICON_URL = `data:image/svg+xml;base64,${btoa(SHIP_ICON_SVG)}`

const LEVEL_VIEW = {
  L1: { center: [105.5, 34.5] as [number, number], zoom: 3.3, pitch: 34, bearing: -8 },
  L2: { center: [38.5, 20.5] as [number, number], zoom: 5.4, pitch: 42, bearing: 12 },
  L3: { center: [121.47, 31.23] as [number, number], zoom: 10.2, pitch: 52, bearing: -22 },
}

const LEVEL_LABELS: Record<keyof typeof LEVEL_VIEW, string> = {
  L1: 'Global',
  L2: 'Red Sea Corridor',
  L3: 'China Coast',
}

const MOCK_RED_SEA_FLOW: OdFlow = {
  source: { code: 'CNSHA', coords: [121.47, 31.23] },
  target: { code: 'NLRTM', coords: [4.48, 51.92] },
  volume: 2200,
  route: [
    [121.47, 31.23],
    [121.0, 22.0],
    [118.0, 15.0],
    [110.0, 5.0],
    [103.9, 1.25],
    [90.0, 8.0],
    [75.0, 10.0],
    [62.0, 12.0],
    [55.0, 18.0],
    [50.0, 24.0],
    [45.0, 12.8],
    [43.3, 12.6],
    [42.0, 13.0],
    [39.5, 19.5],
    [38.8, 22.7],
    [35.5, 24.0],
    [33.0, 31.2],
    [29.5, 31.2],
    [28.0, 31.5],
    [25.5, 31.2],
    [20.0, 35.0],
    [12.0, 40.0],
    [6.0, 45.0],
    [4.48, 51.92],
  ],
}

const getFlowPath = (flow: OdFlow): [number, number][] => {
  if (flow.route && flow.route.length >= 2) {
    return flow.route
  }
  return [flow.source.coords, flow.target.coords]
}

const interpolatePathPoint = (path: [number, number][], progress: number): [number, number] => {
  if (path.length === 0) {
    return [0, 0]
  }
  if (path.length === 1) {
    return path[0]
  }

  const clamped = ((progress % 1) + 1) % 1
  const segLengths: number[] = []
  let total = 0

  for (let i = 0; i < path.length - 1; i += 1) {
    const [x1, y1] = path[i]
    const [x2, y2] = path[i + 1]
    const len = Math.hypot(x2 - x1, y2 - y1)
    segLengths.push(len)
    total += len
  }

  if (total === 0) {
    return path[0]
  }

  const target = clamped * total
  let walk = 0
  for (let i = 0; i < segLengths.length; i += 1) {
    const len = segLengths[i]
    if (walk + len >= target) {
      const t = (target - walk) / len
      const [x1, y1] = path[i]
      const [x2, y2] = path[i + 1]
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]
    }
    walk += len
  }
  return path[path.length - 1]
}

const statusColor = (statusCode: number): [number, number, number] => {
  if (statusCode === 5) {
    return [245, 158, 11]
  }
  if (statusCode === 3) {
    return [6, 182, 212]
  }
  return [34, 197, 94]
}

const fmt = (n?: number): string => {
  if (n === undefined || Number.isNaN(n)) {
    return '-'
  }
  return Intl.NumberFormat('en-US').format(n)
}

function App() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<Map | null>(null)
  const overlayRef = useRef<MapboxOverlay | null>(null)

  const [containerInput, setContainerInput] = useState('TCLU1234567')
  const [flowTime, setFlowTime] = useState(0)

  const {
    apiBase,
    wsUrl,
    viewLevel,
    kpi,
    ports,
    flows,
    vesselMap,
    vesselTrails,
    selectedMmsi,
    selectedVessel,
    containerResult,
    loadingContainer,
    wsConnected,
    setViewLevel,
    setKpi,
    setPorts,
    setFlows,
    ingestUpdates,
    setSelectedMmsi,
    setSelectedVessel,
    setContainerResult,
    setLoadingContainer,
    setWsConnected,
  } = useWorldStore()

  const vessels = useMemo(() => Object.values(vesselMap) as VesselRender[], [vesselMap])

  const tripRows = useMemo(() => {
    return Object.entries(vesselTrails)
      .filter(([, points]) => points.length > 1)
      .map(([mmsi, points]) => ({
        mmsi: Number(mmsi),
        path: points.map((p) => [p.lon, p.lat]),
        timestamps: points.map((p) => p.ts),
        statusCode: vesselMap[Number(mmsi)]?.statusCode ?? 1,
      }))
  }, [vesselTrails, vesselMap])

  const mergedFlows = useMemo(() => {
    if (flows.length === 0) {
      return [MOCK_RED_SEA_FLOW]
    }
    const exists = flows.some(
      (flow) => flow.source.code === MOCK_RED_SEA_FLOW.source.code && flow.target.code === MOCK_RED_SEA_FLOW.target.code,
    )
    return exists ? flows : [...flows, MOCK_RED_SEA_FLOW]
  }, [flows])

  const flowPaths = useMemo(() => {
    return mergedFlows.map((flow, idx) => ({
      id: `${flow.source.code}-${flow.target.code}-${idx}`,
      volume: flow.volume,
      path: getFlowPath(flow),
    }))
  }, [mergedFlows])

  const flowParticles = useMemo(() => {
    return flowPaths.map((item, idx) => {
      const speed = 0.018 + Math.min(0.03, item.volume / 90000)
      const offset = ((idx * 0.11) % 1 + flowTime * speed) % 1
      return {
        id: item.id,
        volume: item.volume,
        position: interpolatePathPoint(item.path, offset),
      }
    })
  }, [flowPaths, flowTime])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return
    }

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: LEVEL_VIEW.L1.center,
      zoom: LEVEL_VIEW.L1.zoom,
      pitch: LEVEL_VIEW.L1.pitch,
      bearing: LEVEL_VIEW.L1.bearing,
    })

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right')

    const overlay = new MapboxOverlay({ interleaved: true, layers: [] })
    map.addControl(overlay)

    mapRef.current = map
    overlayRef.current = overlay

    return () => {
      overlay.finalize()
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }

    const v = LEVEL_VIEW[viewLevel]
    map.easeTo({
      center: v.center,
      zoom: v.zoom,
      pitch: v.pitch,
      bearing: v.bearing,
      duration: 1100,
    })
  }, [viewLevel])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setFlowTime((v) => v + 1)
    }, 180)
    return () => {
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    let active = true

    const run = async () => {
      try {
        const [kpiResp, portsResp, flowsResp] = await Promise.all([
          fetch(`${apiBase}/api/dashboard/kpi`),
          fetch(`${apiBase}/api/ports/stats`),
          fetch(`${apiBase}/api/od/flows`),
        ])

        if (!active) {
          return
        }

        if (kpiResp.ok) {
          setKpi((await kpiResp.json()) as NonNullable<typeof kpi>)
        }
        if (portsResp.ok) {
          setPorts((await portsResp.json()) as PortStat[])
        }
        if (flowsResp.ok) {
          setFlows((await flowsResp.json()) as OdFlow[])
        }
      } catch {
        // Keep previous state for resilience.
      }
    }

    run()
    const timer = window.setInterval(run, 10000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [apiBase, setFlows, setKpi, setPorts])

  useEffect(() => {
    let ws: WebSocket | null = null
    let reconnectTimer: number | null = null
    let canceled = false

    const connect = () => {
      ws = new WebSocket(wsUrl)

      ws.onopen = () => {
        setWsConnected(true)
      }

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as { ts: number; updates: VesselUpdate[] }
          if (payload?.ts && Array.isArray(payload?.updates)) {
            ingestUpdates(payload.ts, payload.updates)
          }
        } catch {
          // Ignore malformed payloads.
        }
      }

      ws.onerror = () => {
        setWsConnected(false)
      }

      ws.onclose = () => {
        setWsConnected(false)
        if (!canceled) {
          reconnectTimer = window.setTimeout(connect, 2000)
        }
      }
    }

    connect()

    return () => {
      canceled = true
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
      }
      if (ws && ws.readyState <= WebSocket.OPEN) {
        ws.close()
      }
    }
  }, [ingestUpdates, setWsConnected, wsUrl])

  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) {
      return
    }

    const trails = new TripsLayer({
      id: 'trails',
      data: tripRows,
      getPath: (d: { path: number[][] }) => d.path as any,
      getTimestamps: (d: { timestamps: number[] }) => d.timestamps,
      getColor: (d: { statusCode: number }) => [...statusColor(d.statusCode), 180],
      widthMinPixels: 2,
      rounded: true,
      trailLength: 90,
      currentTime: Date.now() / 1000,
      capRounded: true,
      jointRounded: true,
      fadeTrail: true,
      opacity: 0.72,
      pickable: false,
    })

    const vesselLayer = new IconLayer({
      id: 'vessels',
      data: vessels,
      getPosition: (d: VesselRender) => [d.lon, d.lat],
      getColor: (d: VesselRender) => statusColor(d.statusCode),
      getIcon: () => ({
        url: SHIP_ICON_URL,
        width: 64,
        height: 64,
        anchorY: 32,
      }),
      getSize: (d: VesselRender) => (selectedMmsi === d.mmsi ? 30 : 22),
      sizeScale: 1,
      getAngle: (d: VesselRender) => d.heading,
      billboard: true,
      pickable: true,
      onClick: (info: { object?: VesselRender }) => {
        if (info.object) {
          setSelectedMmsi(info.object.mmsi)
        }
      },
    })

    const portColumns = new ColumnLayer({
      id: 'port-columns',
      data: ports,
      getPosition: (d: PortStat) => d.coords,
      getFillColor: (d: PortStat) => [...d.metrics.color, 220],
      getElevation: (d: PortStat) => d.metrics.throughput,
      elevationScale: 0.15,
      radius: 24000,
      diskResolution: 20,
      extruded: true,
      pickable: true,
      autoHighlight: true,
    })

    const shippingLanes = new PathLayer({
      id: 'shipping-lanes',
      data: flowPaths,
      getPath: (d: { path: [number, number][] }) => d.path,
      getColor: [45, 212, 191, 185],
      getWidth: (d: { volume: number }) => Math.max(1.5, d.volume / 900),
      widthUnits: 'pixels',
      rounded: true,
      capRounded: true,
      jointRounded: true,
      pickable: true,
      opacity: 0.68,
    })

    const laneParticles = new ScatterplotLayer({
      id: 'lane-particles',
      data: flowParticles,
      getPosition: (d: { position: [number, number] }) => d.position,
      getFillColor: [250, 204, 21, 230],
      getRadius: (d: { volume: number }) => Math.max(15000, d.volume * 7),
      radiusUnits: 'meters',
      radiusMinPixels: 2,
      radiusMaxPixels: 10,
      stroked: false,
      pickable: false,
      opacity: 0.92,
    })

    const geofences = new PolygonLayer({
      id: 'geofences',
      data: ports,
      getPolygon: (d: PortStat) => d.geofence,
      getLineColor: [14, 165, 233, 220],
      getFillColor: [14, 165, 233, 30],
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
      stroked: true,
      filled: true,
      pickable: false,
    })

    const portLabels = new TextLayer({
      id: 'port-labels',
      data: ports,
      getPosition: (d: PortStat) => d.coords,
      getText: (d: PortStat) => d.name,
      getColor: [226, 232, 240, 230],
      getSize: 14,
      sizeUnits: 'pixels',
      sizeMinPixels: 10,
      sizeMaxPixels: 18,
      background: true,
      getBackgroundColor: [2, 6, 23, 180],
      backgroundPadding: [6, 4],
      billboard: true,
      pickable: false,
      minZoom: 4,
    })

    overlay.setProps({
      layers: [trails, shippingLanes, laneParticles, geofences, portColumns, portLabels, vesselLayer],
    })
  }, [flowParticles, flowPaths, ports, selectedMmsi, setSelectedMmsi, tripRows, vessels])

  useEffect(() => {
    if (selectedMmsi === null) {
      setSelectedVessel(null)
      return
    }

    let canceled = false
    const run = async () => {
      try {
        const resp = await fetch(`${apiBase}/api/vessels/${selectedMmsi}`)
        if (!resp.ok || canceled) {
          return
        }
        setSelectedVessel((await resp.json()) as VesselDetail)
      } catch {
        if (!canceled) {
          setSelectedVessel(null)
        }
      }
    }

    run()
    const timer = window.setInterval(run, 7000)
    return () => {
      canceled = true
      window.clearInterval(timer)
    }
  }, [apiBase, selectedMmsi, setSelectedVessel])

  const handleContainerSearch = async () => {
    const value = containerInput.trim().toUpperCase()
    if (!value) {
      return
    }
    setLoadingContainer(true)
    try {
      const resp = await fetch(`${apiBase}/api/containers/${encodeURIComponent(value)}/locate`)
      if (!resp.ok) {
        setContainerResult(null)
        return
      }
      const result = (await resp.json()) as ContainerLocate
      setContainerResult(result)

      const map = mapRef.current
      if (map) {
        map.easeTo({ center: result.coords, zoom: 6.8, pitch: 45, duration: 1200 })
      }
    } finally {
      setLoadingContainer(false)
    }
  }

  return (
    <div className="page-root">
      <div ref={containerRef} className="map-root" />

      <aside className="hud hud-top">
        <div className="hud-title">Global Shipping Visualization Platform</div>
        <div className="hud-row">
          <span className="tag">WebSocket</span>
          <span className={wsConnected ? 'dot online' : 'dot offline'} />
          <span>{wsConnected ? 'Live Connected' : 'Disconnected'}</span>
        </div>
        <div className="kpi-grid">
          <div className="kpi-item">
            <div className="kpi-label">Vessels In Transit</div>
            <div className="kpi-value">{fmt(kpi?.vessels_in_transit)}</div>
          </div>
          <div className="kpi-item">
            <div className="kpi-label">Daily Throughput (TEU)</div>
            <div className="kpi-value">{fmt(kpi?.daily_total_throughput_teu)}</div>
          </div>
          <div className="kpi-item">
            <div className="kpi-label">Delay Alarm</div>
            <div className="kpi-value warn">{fmt(kpi?.delay_alarm_count)}</div>
          </div>
          <div className="kpi-item">
            <div className="kpi-label">Off-route Alarm</div>
            <div className="kpi-value warn">{fmt(kpi?.off_route_alarm_count)}</div>
          </div>
        </div>
      </aside>

      <section className="hud hud-right">
        <div className="panel-title">View Level</div>
        <div className="level-row">
          {(['L1', 'L2', 'L3'] as const).map((level) => (
            <button
              key={level}
              className={level === viewLevel ? 'level-btn active' : 'level-btn'}
              onClick={() => setViewLevel(level)}
            >
              {LEVEL_LABELS[level]}
            </button>
          ))}
        </div>

        <div className="panel-title">Container Tracking</div>
        <div className="search-row">
          <input
            value={containerInput}
            onChange={(e) => setContainerInput(e.target.value)}
            placeholder="Enter container no."
          />
          <button onClick={handleContainerSearch} disabled={loadingContainer}>
            {loadingContainer ? '...' : 'Locate'}
          </button>
        </div>
        {containerResult && (
          <div className="container-card">
            <div>{containerResult.container_no}</div>
            <div>Mode: {containerResult.mode}</div>
            <div>Name: {containerResult.name ?? '-'}</div>
            <div>
              Position: {containerResult.coords[1].toFixed(3)}, {containerResult.coords[0].toFixed(3)}
            </div>
          </div>
        )}
      </section>

      {selectedVessel && (
        <section className="hud hud-bottom">
          <div className="panel-title">Vessel Detail</div>
          <div className="detail-grid">
            <div>MMSI: {selectedVessel.mmsi}</div>
            <div>Name: {selectedVessel.name}</div>
            <div>SOG: {selectedVessel.sog} kn</div>
            <div>COG: {selectedVessel.cog}°</div>
            <div>Status: {selectedVessel.status}</div>
            <div>ETA: {new Date(selectedVessel.eta * 1000).toLocaleString()}</div>
          </div>
        </section>
      )}
    </div>
  )
}

export default App
