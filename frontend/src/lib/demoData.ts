import type { RouteData, Vehicle } from '../types'

export const demoRoutes: RouteData[] = [
  { id: 'M', name: 'สาย มอ แดง', label: 'ขนส่งอุบลราชธานี - มหาวิทยาลัยอุบลราชธานี', color: '#f20d1b', origin_name: 'ขนส่งอุบลราชธานี', destination_name: 'มหาวิทยาลัยอุบลราชธานี', outbound_file: 'route-mor-daeng-outbound.geojson', inbound_file: 'route-mor-daeng-inbound.geojson' },
  { id: '7', name: 'สาย 7', label: 'เส้นทางสาย 7', color: '#70269a', outbound_file: 'route-7-outbound.geojson', inbound_file: null },
]
export const demoVehicles: Vehicle[] = [
  { id: 'M-01', route_id: 'M', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: 'M-02', route_id: 'M', direction: 'inbound', status: 'running', connection_state: 'demo' },
  { id: '7-01', route_id: '7', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: '7-02', route_id: '7', direction: 'inbound', status: 'running', connection_state: 'demo' },
]
