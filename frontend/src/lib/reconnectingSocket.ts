export const RECONNECT_BASE_MS = 1000
export const RECONNECT_MAX_MS = 30000

export type SocketLike = {
  onopen: (() => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  close(): void
}

type Options = {
  url: string
  onMessage: (data: string) => void
  onOpen?: () => void
  onClose?: () => void
  createSocket?: (url: string) => SocketLike
  random?: () => number
}

export type ReconnectingSocket = {
  /** Connect right away unless a socket is already open or connecting (e.g. when the network comes back). */
  reconnectNow: () => void
  isOpen: () => boolean
  close: () => void
}

/** Exponential backoff with jitter: about 1 s, 2 s, 4 s ... capped at 30 s, between half and the full delay. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt)
  return Math.round(ceiling * (0.5 + random() / 2))
}

const defaultCreate = (url: string) => new WebSocket(url) as unknown as SocketLike

export function openReconnectingSocket(options: Options): ReconnectingSocket {
  const { url, onMessage, onOpen, onClose, createSocket = defaultCreate, random = Math.random } = options
  let socket: SocketLike | null = null
  let open = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const scheduleReconnect = () => {
    if (stopped || timer !== null) return
    timer = setTimeout(connect, reconnectDelay(attempt++, random))
  }

  function connect() {
    timer = null
    if (stopped) return
    let created: SocketLike
    try {
      created = createSocket(url)
    } catch {
      scheduleReconnect()
      return
    }
    socket = created
    open = false
    // Events of a socket that was already replaced or closed must not touch the current state.
    created.onopen = () => {
      if (socket !== created) return
      open = true
      attempt = 0
      onOpen?.()
    }
    created.onmessage = event => {
      if (socket !== created) return
      onMessage(event.data)
    }
    created.onerror = () => undefined // a close event always follows
    created.onclose = () => {
      if (socket !== created) return
      socket = null
      open = false
      onClose?.()
      scheduleReconnect()
    }
  }

  connect()

  return {
    reconnectNow() {
      if (stopped || socket !== null) return
      if (timer !== null) clearTimeout(timer)
      connect()
    },
    isOpen: () => open && socket !== null,
    close() {
      stopped = true
      if (timer !== null) clearTimeout(timer)
      timer = null
      const current = socket
      socket = null
      open = false
      current?.close()
    },
  }
}
