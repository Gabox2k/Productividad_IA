import type { Reporte, RespuestaReparacion, Rol, Ruta, Usuario, UsuarioAdmin } from "../types"
import type { Coordenadas } from "../utils/distancia"

const TOKEN_KEY = "token"

export function obtenerToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function guardarToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function borrarToken() {
  localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

// Rutas relativas: en dev, el proxy de Vite las reenvía a localhost:5000;
// en producción, Express sirve el frontend y la API desde el mismo origen.
async function pedido<T>(url: string, opciones: RequestInit = {}): Promise<T> {
  const token = obtenerToken()
  const headers = new Headers(opciones.headers)
  if (token) headers.set("Authorization", `Bearer ${token}`)

  const res = await fetch(url, { ...opciones, headers })

  if (res.status === 401) {
    borrarToken()
  }

  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // respuesta sin cuerpo JSON
  }

  if (!res.ok) {
    const mensaje = (data as { error?: string } | null)?.error || "Ocurrió un error inesperado."
    throw new ApiError(mensaje, res.status)
  }

  return data as T
}

export const api = {
  login(email: string, password: string) {
    return pedido<{ token: string; usuario: Usuario }>("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    })
  },

  registro(nombre: string, email: string, password: string) {
    return pedido<Usuario>("/api/auth/registro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombre, email, password }),
    })
  },

  me() {
    return pedido<Usuario>("/api/auth/me")
  },

  crearReporte(direccion: string, archivo: File, ubicacionGPS?: { lat: number; lon: number }) {
    const formData = new FormData()
    formData.append("direccion", direccion)
    formData.append("archivo", archivo)
    if (ubicacionGPS) {
      formData.append("latitud", String(ubicacionGPS.lat))
      formData.append("longitud", String(ubicacionGPS.lon))
    }

    return pedido<Reporte>("/api/baches", {
      method: "POST",
      body: formData,
    })
  },

  direccionActual(lat: number, lon: number) {
    return pedido<{ direccion: string | null }>(`/api/baches/direccion-actual?lat=${lat}&lon=${lon}`)
  },

  misReportes() {
    return pedido<Reporte[]>("/api/baches/mis-reportes")
  },

  todosLosReportes() {
    return pedido<Reporte[]>("/api/baches/todos")
  },

  reportesPublicos() {
    return pedido<Reporte[]>("/api/baches/publicos")
  },

  // La evidencia (foto del bache reparado + materiales usados) es obligatoria
  // para el trabajador y la valida el backend; el admin cierra reportes sin
  // ella desde el mapa de administración.
  marcarReparado(id: number, evidencia?: { foto: File; materiales: string }) {
    if (!evidencia) {
      return pedido<Reporte>(`/api/baches/${id}/reparado`, { method: "PATCH" })
    }

    const formData = new FormData()
    formData.append("foto", evidencia.foto)
    formData.append("materiales", evidencia.materiales)

    return pedido<Reporte>(`/api/baches/${id}/reparado`, { method: "PATCH", body: formData })
  },

  confirmarReparacion(id: number) {
    return pedido<RespuestaReparacion>(`/api/baches/${id}/confirmar-reparacion`, { method: "POST" })
  },

  rechazarReparacion(id: number) {
    return pedido<RespuestaReparacion>(`/api/baches/${id}/rechazar-reparacion`, {
      method: "PATCH",
    })
  },

  reclamarBache(id: number) {
    return pedido<Reporte>(`/api/baches/${id}/reclamar`, { method: "POST" })
  },

  liberarBache(id: number) {
    return pedido<{ ok: boolean }>(`/api/baches/${id}/liberar`, { method: "POST" })
  },

  ruta(origen: Coordenadas, destino: Coordenadas, signal?: AbortSignal) {
    const params = new URLSearchParams({
      origenLat: String(origen.lat),
      origenLon: String(origen.lon),
      destinoLat: String(destino.lat),
      destinoLon: String(destino.lon),
    })
    return pedido<Ruta>(`/api/baches/ruta?${params}`, { signal })
  },

  usuarios() {
    return pedido<UsuarioAdmin[]>("/api/usuarios")
  },

  cambiarRol(id: number, rol: Rol) {
    return pedido<Usuario>(`/api/usuarios/${id}/rol`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rol }),
    })
  },
}
