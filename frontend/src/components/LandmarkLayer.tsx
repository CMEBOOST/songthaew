import { useMemo, useState } from 'react'
import { CircleMarker, Pane, Popup, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import { visibleLabelIndexes } from '../lib/landmarks'
import type { Landmark } from '../lib/landmarks'

// Above the route lines (overlayPane, 400) and below the vehicle markers (markerPane, 600).
export function LandmarkLayer({ landmarks }: { landmarks: Landmark[] }) {
  const map = useMap()
  // A fresh object after every zoom/pan, so labels are recomputed for the new screen positions.
  const [view, setView] = useState(() => ({ zoom: map.getZoom() }))
  const refresh = () => setView({ zoom: map.getZoom() })
  useMapEvents({ zoomend: refresh, moveend: refresh })
  const labelled = useMemo(() => {
    const points = landmarks.map(item => {
      const point = map.latLngToContainerPoint([item.latitude, item.longitude])
      return { x: point.x, y: point.y, priority: item.priority }
    })
    return visibleLabelIndexes(points, view.zoom)
  }, [landmarks, map, view])
  return <Pane name="landmarks" style={{ zIndex: 450 }}>
    {landmarks.map((item, index) => {
      const showLabel = labelled.has(index)
      return <CircleMarker key={`${index}-${item.name}`} pane="landmarks" center={[item.latitude, item.longitude]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#8b5cf6', fillOpacity: .85 }}>
        <Popup>{item.name}</Popup>
        {showLabel && <Tooltip key="label" permanent direction="right" offset={[8, 0]} className="lm-label" interactive={false}>{item.name}</Tooltip>}
      </CircleMarker>
    })}
  </Pane>
}
