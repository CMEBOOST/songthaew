import { divIcon } from 'leaflet'

export function vehicleIcon(color: string) {
  return divIcon({
    className: 'bus-marker',
    html: `<span style="background:${color}">🚐</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}
