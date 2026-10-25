import { divIcon } from 'leaflet'

export function vehicleIcon(color: string) {
  return divIcon({
    className: 'bus-marker',
    html: `<span style="background:${color}">🚐</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}

export function endpointIcon(color: string, label: string) {
  return divIcon({
    className: 'endpoint-marker',
    html: `<span style="background:${color}">${label}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  })
}
