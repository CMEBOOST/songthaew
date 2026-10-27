import { useCallback, useMemo, useState } from 'react'
import { CircleMarker, Pane, Popup, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import { visibleLabelIndexes } from '../lib/landmarks'
import type { Landmark } from '../lib/landmarks'

// Above the route lines (overlayPane, 400) and below the vehicle markers (markerPane, 600).
// The pane stays mounted when hidden so toggling does not create a new Leaflet renderer each time.
export function LandmarkLayer({ landmarks, visible = true }: { landmarks: Landmark[]; visible?: boolean }) {
  const map = useMap()
  // A fresh object after every zoom/pan, so labels are recomputed for the new screen positions.
  const [view, setView] = useState(() => ({ zoom: map.getZoom() }))
  const refresh = useCallback(() => setView({ zoom: map.getZoom() }), [map])
  const handlers = useMemo(() => ({ zoomend: refresh, moveend: refresh }), [refresh])
  useMapEvents(handlers)
  const labelled = useMemo(() => {
    const points = landmarks.map(item => {
      const point = map.latLngToContainerPoint([item.latitude, item.longitude])
      return { x: point.x, y: point.y, priority: item.priority }
    })
    return visibleLabelIndexes(points, view.zoom)
  }, [landmarks, map, view])
  return <Pane name="landmarks" style={{ zIndex: 450 }}>
    {visible && landmarks.map((item, index) => {
      const showLabel = labelled.has(index)
      const center: [number, number] = [item.latitude, item.longitude]
      // A small visible dot under a larger invisible circle that takes the taps, so phones can hit it easily.
      return <span key={`${index}-${item.name}`}>
        <CircleMarker pane="landmarks" center={center} radius={6} interactive={false} pathOptions={{ color: '#fff', weight: 2, fillColor: '#8b5cf6', fillOpacity: .85 }} />
        <CircleMarker pane="landmarks" center={center} radius={16} pathOptions={{ stroke: false, fillColor: '#8b5cf6', fillOpacity: 0 }}>
          <Popup>{item.name}</Popup>
          {showLabel && <Tooltip key="label" permanent direction="right" offset={[16, 0]} className="lm-label" interactive={false}>{item.name}</Tooltip>}
        </CircleMarker>
      </span>
    })}
  </Pane>
}
