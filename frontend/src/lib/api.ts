export const API: string = import.meta.env.VITE_API_URL ?? 'http://127.0.0.1:8001'

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API}${path}`)
  if (!response.ok) throw new Error(`Backend HTTP ${response.status}`)
  return response.json()
}

export function wsUrl(): string {
  if (API === '') return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
  return `${API.replace('http', 'ws')}/ws`
}
