export type Point = [number, number]
export type RouteData = { id: string; name: string; label: string; color: string; outbound_file?: string | null; inbound_file?: string | null; origin_name?: string | null; destination_name?: string | null }
export type Vehicle = { id: string; route_id: string; direction: 'outbound' | 'inbound'; status: string; location?: { latitude: number; longitude: number; accuracy?: number } | null; connection_state?: string; last_updated?: string | null }
export type Stop = { name: string; position: Point }
