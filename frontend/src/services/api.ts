import type { Reporte, RespuestaReparacion, Rol, Ruta, Usuario, UsuarioAdmin } from "../types"
import type { Coordenadas } from "../utils/distancia"

import { apiDemo, cerrarSesionDemo, clavePerfilDemo, esDemo } from "./demo"

export const TOKEN_KEY = esDemo ? clavePerfilDemo : "token"
export const SESION_INVALIDA = "sesion-invalida"

export function obtenerToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function guardarToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function borrarToken() {
  if (esDemo) cerrarSesionDemo()
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function pedido<T>(url: string, opciones: RequestInit = {}, autenticado = true): Promise<T> {
  const token = autenticado ? obtenerToken() : null
  const headers = new Headers(opciones.headers)
  if (token) headers.set("Authorization", `Bearer ${token}`)

  let res: Response
  try {
    res = await fetch(url, { ...opciones, headers })
  } catch (err) {
    if (err instanceof TypeError) throw new ApiError("No se pudo conectar con el servidor. Volvé a intentar.", 0)
    throw err
  }

  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    if (res.ok) throw new ApiError("El servidor devolvió una respuesta inesperada.", 502)
  }

  if (!res.ok) {
    const mensaje = (data as { error?: string } | null)?.error || "Ocurrió un error inesperado."
    if (res.status === 401 && token && token === obtenerToken()) {
      borrarToken()
      window.dispatchEvent(new CustomEvent(SESION_INVALIDA, { detail: mensaje }))
    }
    throw new ApiError(mensaje, res.status)
  }

  return data as T
}

const apiReal = {
  login(email: string, password: string) {
    return pedido<{ token: string; usuario: Usuario }>("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }, false)
  },

  registro(nombre: string, email: string, password: string) {
    return pedido<Usuario>("/api/auth/registro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombre, email, password }),
    }, false)
  },

  me() {
    return pedido<Usuario>("/api/auth/me")
  },

  crearReporte(direccion: string, archivo: File, ubicacionGPS?: { lat: number; lon: number }, comentarioIncidente?: string) {
    const formData = new FormData()
    formData.append("direccion", direccion)
    formData.append("archivo", archivo)
    if (comentarioIncidente) formData.append("comentario_incidente", comentarioIncidente)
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

export const api: typeof apiReal = esDemo ? apiDemo : apiReal
