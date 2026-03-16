import { create } from 'zustand'

export type VesselUpdate = [number, number, number, number, number, number]

export type VesselPoint = {
  lon: number
  lat: number
  ts: number
}

export type VesselDetail = {
  mmsi: number
  name: string
  coords: [number, number]
  sog: number
  cog: number
  status_code: number
  status: string
  eta: number
  destination: string
}

export type PortStat = {
  code: string
  name: string
  coords: [number, number]
  geofence: [number, number][]
  metrics: {
    throughput: number
    color: [number, number, number]
    anchored_vessels: number
    timestamp: number
  }
}

export type OdFlow = {
  source: { code: string; coords: [number, number] }
  target: { code: string; coords: [number, number] }
  volume: number
  route?: [number, number][]
}

export type ContainerLocate = {
  container_no: string
  mode: 'vessel' | 'port'
  coords: [number, number]
  mmsi?: number
  code?: string
  name?: string
  eta?: number
}

type VesselRender = {
  mmsi: number
  lat: number
  lon: number
  heading: number
  speed: number
  statusCode: number
}

type KPI = {
  vessels_in_transit: number
  daily_total_throughput_teu: number
  delay_alarm_count: number
  off_route_alarm_count: number
  alarm_total: number
}

type ViewLevel = 'L1' | 'L2' | 'L3'

type WorldState = {
  apiBase: string
  wsUrl: string
  viewLevel: ViewLevel
  kpi: KPI | null
  ports: PortStat[]
  flows: OdFlow[]
  vesselMap: Record<number, VesselRender>
  vesselTrails: Record<number, VesselPoint[]>
  selectedMmsi: number | null
  selectedVessel: VesselDetail | null
  containerResult: ContainerLocate | null
  loadingContainer: boolean
  wsConnected: boolean
  setViewLevel: (view: ViewLevel) => void
  setKpi: (kpi: KPI) => void
  setPorts: (ports: PortStat[]) => void
  setFlows: (flows: OdFlow[]) => void
  ingestUpdates: (ts: number, updates: VesselUpdate[]) => void
  setSelectedMmsi: (mmsi: number | null) => void
  setSelectedVessel: (detail: VesselDetail | null) => void
  setContainerResult: (result: ContainerLocate | null) => void
  setLoadingContainer: (value: boolean) => void
  setWsConnected: (value: boolean) => void
}

const envBase = import.meta.env.VITE_API_BASE as string | undefined
const envWsUrl = import.meta.env.VITE_WS_URL as string | undefined

const normalizeApiBase = (raw?: string): string => {
  const fallback = 'http://localhost:8000'
  const value = raw?.trim() || fallback
  try {
    const u = new URL(value)
    const path = u.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
    return `${u.origin}${path}`
  } catch {
    return fallback
  }
}

const buildWsUrl = (base: string, explicit?: string): string => {
  if (explicit?.trim()) {
    return explicit.trim()
  }
  const u = new URL(base)
  const wsProtocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  const basePath = u.pathname.replace(/\/+$/, '')
  return `${wsProtocol}//${u.host}${basePath}/topic/vessels/live`
}

const apiBase = normalizeApiBase(envBase)
const wsUrl = buildWsUrl(apiBase, envWsUrl)

export const useWorldStore = create<WorldState>((set) => ({
  apiBase,
  wsUrl,
  viewLevel: 'L1',
  kpi: null,
  ports: [],
  flows: [],
  vesselMap: {},
  vesselTrails: {},
  selectedMmsi: null,
  selectedVessel: null,
  containerResult: null,
  loadingContainer: false,
  wsConnected: false,
  setViewLevel: (view) => set({ viewLevel: view }),
  setKpi: (kpi) => set({ kpi }),
  setPorts: (ports) => set({ ports }),
  setFlows: (flows) => set({ flows }),
  ingestUpdates: (ts, updates) =>
    set((state) => {
      const nextMap = { ...state.vesselMap }
      const nextTrails = { ...state.vesselTrails }

      for (const update of updates) {
        const [mmsi, lat, lon, heading, speed, statusCode] = update
        nextMap[mmsi] = { mmsi, lat, lon, heading, speed, statusCode }

        const points = nextTrails[mmsi] ? [...nextTrails[mmsi]] : []
        points.push({ lon, lat, ts })
        nextTrails[mmsi] = points.slice(-90)
      }

      return { vesselMap: nextMap, vesselTrails: nextTrails }
    }),
  setSelectedMmsi: (mmsi) => set({ selectedMmsi: mmsi }),
  setSelectedVessel: (detail) => set({ selectedVessel: detail }),
  setContainerResult: (result) => set({ containerResult: result }),
  setLoadingContainer: (value) => set({ loadingContainer: value }),
  setWsConnected: (value) => set({ wsConnected: value }),
}))
