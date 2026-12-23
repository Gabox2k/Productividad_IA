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
  ultimasRespuestas.clear()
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

// Última respuesta de cada listado que se consulta seguido (los mapas). El
// servidor contesta 304 si no cambió nada y se reutiliza la misma: además de
// no descargar la lista otra vez, al ser el mismo objeto React no redibuja.
const ultimasRespuestas = new Map<string, { token: string | null; etiqueta: string; datos: unknown }>()

async function listado<T>(url: string): Promise<T> {
  const token = obtenerToken()
  const anterior = ultimasRespuestas.get(url)
  const headers = new Headers()
  if (anterior && anterior.token === token) headers.set("If-None-Match", anterior.etiqueta)

  let etiqueta: string | null = null
  let sinCambios = false
  const datos = await pedido<T>(url, { headers, cache: "no-store" }, true, (res) => {
    etiqueta = res.headers.get("ETag")
    sinCambios = res.status === 304
  })
  if (sinCambios && anterior) return anterior.datos as T
  if (etiqueta) ultimasRespuestas.set(url, { token, etiqueta, datos })
  return datos
}

async function pedido<T>(
  url: string,
  opciones: RequestInit = {},
  autenticado = true,
  alResponder?: (res: Response) => void,
): Promise<T> {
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

  alResponder?.(res)
  if (res.status === 304) return null as T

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

  // Borra la cuenta propia; pide la contraseña para confirmar.
  borrarCuenta(password: string) {
    return pedido<{ ok: boolean }>("/api/auth/cuenta", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    })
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

  // Un reporte propio, para seguir cómo va su análisis.
  reporte(id: number) {
    return pedido<Reporte>(`/api/baches/${id}`, { cache: "no-store" })
  },

  direccionActual(lat: number, lon: number) {
    return pedido<{ direccion: string | null }>(`/api/baches/direccion-actual?lat=${lat}&lon=${lon}`)
  },

  misReportes() {
    return listado<Reporte[]>("/api/baches/mis-reportes")
  },

  todosLosReportes() {
    return listado<Reporte[]>("/api/baches/todos")
  },

  reportesPublicos() {
    return listado<Reporte[]>("/api/baches/publicos")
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
