import type { Reporte, Rol, Ruta, Usuario, UsuarioAdmin } from "../types"
import { distanciaMetros, type Coordenadas } from "../utils/distancia"
import { eliminarFotoLocal, guardarFotoLocal, urlFotoDemo } from "./fotosDemo"
import { derivarClave, salAleatoria } from "./credencialesDemo"
import { compartirReporteDemo, urlReportesDemo } from "./analisisDemo"

export const esDemo = import.meta.env.MODE === "pages"
export const clavePerfilDemo = "analizador-baches:demo:perfil"
const claveDatos = "analizador-baches:demo:v1"
export const ubicacionDemo = { lat: -25.28761, lon: -57.61518 }
export const direccionDemo = "Av. España y Brasil, Asunción"
export const fotoBache = import.meta.env.BASE_URL + "demo/bache.webp"
export const fotoReparado = import.meta.env.BASE_URL + "demo/reparado.webp"
const muestras = new WeakMap<File, string>()

export async function archivoDeEjemplo(url: string) {
  const respuesta = await fetch(url)
  if (!respuesta.ok) throw new Error("No se pudo cargar la foto de ejemplo.")
  const archivo = new File([await respuesta.blob()], "ejemplo.webp", { type: "image/webp" })
  if (url === fotoBache || url === fotoReparado) muestras.set(archivo, url)
  return archivo
}

export const perfiles = {
  usuario: { id: 1, nombre: "Ciudadana de ejemplo", email: "ciudadana@example.test", rol: "usuario" },
  trabajador: { id: 2, nombre: "Trabajador de ejemplo", email: "trabajador@example.test", rol: "trabajador" },
  admin: { id: 3, nombre: "Administradora de ejemplo", email: "admin@example.test", rol: "admin" },
} as const

type ReporteLocal = Reporte & { usuario_id: number }

// En la demo hay una sola persona por navegador, así que su respuesta decide
// sola (en el servidor real hacen falta varios vecinos).
const votosDemo = { votos_reparado: 0, votos_roto: 0, votos_necesarios: 1, mi_voto: null }
interface Datos {
  reportes: ReporteLocal[]
  usuarios: UsuarioAdmin[]
  credenciales?: { usuario_id: number; sal: string; clave: string; sesion?: string }[]
}

function perfilActual(): Usuario {
  const token = localStorage.getItem(clavePerfilDemo)
  if (token === "usuario" || token === "trabajador" || token === "admin") return perfiles[token]
  if (token) {
    const estado = datos()
    const cuenta = estado.credenciales?.find(c => c.sesion === token)
    const usuario = cuenta && estado.usuarios.find(u => u.id === cuenta.usuario_id)
    if (usuario) return usuario
    localStorage.removeItem(clavePerfilDemo)
    window.dispatchEvent(new CustomEvent("sesion-invalida", { detail: "Tu sesión terminó. Volvé a ingresar." }))
  }
  throw new Error("Iniciá sesión o elegí un perfil de ejemplo.")
}

export function cerrarSesionDemo() {
  const token = localStorage.getItem(clavePerfilDemo)
  localStorage.removeItem(clavePerfilDemo)
  if (!token || Object.hasOwn(perfiles, token)) return
  const estado = datos()
  const cuenta = estado.credenciales?.find(c => c.sesion === token)
  if (cuenta) {
    delete cuenta.sesion
    guardar(estado)
  }
}

function reporteDeEjemplo(id: number, direccion: string, gps: Coordenadas, usuario_id: number): ReporteLocal {
  return {
    id, direccion, usuario_id, latitud: gps.lat, longitud: gps.lon, estado: "pendiente",
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: "Mediano", profundidad_estimada: "Superficial",
    ubicacion_en_via: "Carril lateral", descripcion: "Bache con bordes irregulares en el pavimento.",
    riesgos: "Posible daño a neumáticos.", recomendacion: "Señalizar y programar la reparación.",
    archivo_url: fotoBache, archivo_tipo: "imagen", creado_en: new Date().toISOString(),
    comentario_incidente: null, reparado_en: null, reparado_por: null, reparacion_confirmada: 0,
    reparacion_foto_url: null, reparacion_materiales: null, en_progreso_por: null, en_progreso_hasta: null,
    ...votosDemo,
  }
}

function iniciales(): Datos {
  const reportes = [
    reporteDeEjemplo(3, "Av. España y Río de Janeiro, Asunción", { lat: -25.288, lon: -57.611 }, 1),
    reporteDeEjemplo(2, "Calle Perú, Asunción", { lat: -25.289, lon: -57.608 }, 4),
    reporteDeEjemplo(1, "Calle Brasil, Asunción", { lat: -25.291, lon: -57.614 }, 1),
  ]
  reportes[0].comentario_incidente = "Una rueda se dañó al pasar por el bache."
  Object.assign(reportes[2], {
    estado: "reparado", reparado_en: reportes[2].creado_en, reparado_por: 2,
    reparacion_foto_url: fotoReparado, reparacion_materiales: "Mezcla asfáltica y compactadora.",
  })
  const usuarios = [...Object.values(perfiles), {
    id: 4, nombre: "Andrea Rojas", email: "andrea@example.test", rol: "usuario" as const,
  }].map(u => ({ ...u, creado_en: reportes[0].creado_en }))
  return { reportes, usuarios }
}

function datos(): Datos {
  const guardado = localStorage.getItem(claveDatos)
  if (guardado) {
    // Los datos guardados por versiones anteriores no traen los votos.
    const previos = JSON.parse(guardado) as Datos
    previos.reportes = previos.reportes.map(r => ({ ...votosDemo, ...r }))
    return previos
  }
  const nuevos = iniciales()
  guardar(nuevos)
  return nuevos
}

function guardar(estado: Datos) {
  localStorage.setItem(claveDatos, JSON.stringify(estado))
}

async function registrarCuenta(nombre: string, email: string, password: string): Promise<Usuario> {
  nombre = nombre.trim()
  email = email.trim().toLowerCase()
  if (!nombre || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Ingresá tu nombre y un email válido.")
  if (password.length < 8) throw new Error("La contraseña debe tener al menos 8 caracteres.")

  const sal = salAleatoria()
  const clave = await derivarClave(password, sal)
  function guardarCuenta() {
    const estado = datos()
    if (estado.usuarios.some(u => u.email.toLowerCase() === email)) {
      throw new Error("Ya existe una cuenta con ese email en este navegador.")
    }
    const id = Math.max(0, ...estado.usuarios.map(u => u.id)) + 1
    const usuario: UsuarioAdmin = { id, nombre, email, rol: "usuario", creado_en: new Date().toISOString() }
    estado.usuarios.push(usuario)
    estado.credenciales ??= []
    estado.credenciales.push({ usuario_id: id, sal, clave })
    guardar(estado)
    return usuario
  }
  // Dos pestañas pueden terminar la derivación de la contraseña al mismo tiempo.
  if (navigator.locks) return navigator.locks.request(claveDatos + ":registro", guardarCuenta)
  return guardarCuenta()
}

async function iniciarSesion(email: string, password: string) {
  const estado = datos()
  const usuario = estado.usuarios.find(u => u.email === email.trim().toLowerCase())
  const credencial = estado.credenciales?.find(c => c.usuario_id === usuario?.id)
  if (!credencial || await derivarClave(password, credencial.sal) !== credencial.clave) {
    throw new Error("Email o contraseña incorrectos.")
  }
  // Volver a leer tras la operación asíncrona preserva altas y cambios de rol
  // realizados mientras se comprobaba la contraseña.
  const actual = datos()
  const cuenta = actual.credenciales?.find(c => c.usuario_id === credencial.usuario_id)
  const perfil = actual.usuarios.find(u => u.id === credencial.usuario_id)
  if (!cuenta || !perfil) throw new Error("La cuenta ya no está disponible.")
  const token = crypto.randomUUID()
  cuenta.sesion = token
  guardar(actual)
  return { token, usuario: perfil }
}

function modificar(id: number, actualizar: (r: ReporteLocal) => void): ReporteLocal {
  const estado = datos()
  const reporte = estado.reportes.find(r => r.id === id)
  if (!reporte) throw new Error("El reporte ya no está disponible.")
  actualizar(reporte)
  guardar(estado)
  return reporte
}

function cambiarConfirmacion(id: number, aceptar: boolean) {
  return modificar(id, r => {
    if (r.estado !== "reparado" || r.reparacion_confirmada) throw new Error("La reparación ya fue revisada.")
    r.reparacion_confirmada = aceptar ? 1 : 0
    if (!aceptar) {
      r.estado = "pendiente"
      r.reparado_en = null
    }
  })
}

async function guardarConFoto(archivo: File, aplicar: (referencia: string) => ReporteLocal) {
  const muestra = muestras.get(archivo)
  if (muestra) return aplicar(muestra)
  const referencia = await guardarFotoLocal(archivo)
  try {
    return aplicar(referencia)
  } catch (error) {
    // Si falló la escritura de los metadatos, el archivo no tiene reporte.
    await eliminarFotoLocal(referencia).catch(() => {})
    throw error
  }
}

async function mostrarFotos<T extends Reporte>(reporte: T): Promise<T> {
  const [archivo, reparacion] = await Promise.all([
    reporte.archivo_url ? urlFotoDemo(reporte.archivo_url) : null,
    reporte.reparacion_foto_url ? urlFotoDemo(reporte.reparacion_foto_url) : null,
  ])
  return { ...reporte, archivo_url: archivo, reparacion_foto_url: reparacion }
}

// En la demo todo está en este navegador: se borran la cuenta, sus reportes y
// sus fotos. Los perfiles de ejemplo no se pueden borrar.
async function borrarCuentaDemo(password: string) {
  const usuario = perfilActual()
  if (Object.values(perfiles).some(p => p.id === usuario.id)) {
    throw new Error("Los perfiles de ejemplo no se pueden borrar. Creá tu propia cuenta para probarlo.")
  }
  const credencial = datos().credenciales?.find(c => c.usuario_id === usuario.id)
  if (!credencial || await derivarClave(password, credencial.sal) !== credencial.clave) {
    throw new Error("La contraseña no es correcta.")
  }
  const estado = datos()
  const propios = estado.reportes.filter(r => r.usuario_id === usuario.id)
  estado.reportes = estado.reportes.filter(r => r.usuario_id !== usuario.id)
  estado.usuarios = estado.usuarios.filter(u => u.id !== usuario.id)
  estado.credenciales = estado.credenciales?.filter(c => c.usuario_id !== usuario.id)
  guardar(estado)
  localStorage.removeItem(clavePerfilDemo)
  for (const r of propios) {
    for (const referencia of [r.archivo_url, r.reparacion_foto_url]) {
      if (referencia) await eliminarFotoLocal(referencia).catch(() => {})
    }
  }
  return { ok: true }
}

export const apiDemo = {
  login: iniciarSesion,
  registro: registrarCuenta,
  async me() { return perfilActual() },
  borrarCuenta: borrarCuentaDemo,
  async crearReporte(direccion: string, archivo: File, gps?: Coordenadas, comentario?: string) {
    const autor = perfilActual().id
    if (!gps || !(gps.lat >= -90 && gps.lat <= 90 && gps.lon >= -180 && gps.lon <= 180)) {
      throw new Error("Marcá el bache en el mapa o usá tu ubicación actual.")
    }
    // También la foto de ejemplo viaja al buzón, para que el reporte llegue al servidor local.
    const analisis = urlReportesDemo
      ? await compartirReporteDemo(archivo, { direccion, latitud: gps.lat, longitud: gps.lon, comentario })
      : null
    const reporte = await guardarConFoto(archivo, referencia => {
      if (perfilActual().id !== autor) throw new Error("La sesión cambió. Volvé a ingresar para guardar el reporte.")
      const estado = datos()
      const id = Math.max(0, ...estado.reportes.map(r => r.id)) + 1
      const nuevo = reporteDeEjemplo(id, direccion, gps, autor)
      nuevo.archivo_url = referencia
      nuevo.comentario_incidente = comentario?.trim() || null
      if (analisis) {
        Object.assign(nuevo, analisis)
      } else if (referencia !== fotoBache) {
        nuevo.categoria = null
        nuevo.nivel_peligro = null
        nuevo.dimension_estimada = null
        nuevo.profundidad_estimada = null
        nuevo.ubicacion_en_via = null
        nuevo.riesgos = null
        nuevo.recomendacion = null
        nuevo.descripcion = "Foto guardada en este navegador. Sin análisis de IA."
      }
      estado.reportes.unshift(nuevo)
      guardar(estado)
      return nuevo
    })
    return mostrarFotos(reporte)
  },
  async direccionActual() { return { direccion: direccionDemo } },
  // En la demo el análisis es inmediato: el reporte ya llega analizado.
  async reporte(id: number) {
    const reporte = datos().reportes.find(r => r.id === id && r.usuario_id === perfilActual().id)
    if (!reporte) throw new Error("Reporte no encontrado.")
    return mostrarFotos(reporte)
  },
  async misReportes() {
    const autor = perfilActual().id
    return Promise.all(datos().reportes.filter(r => r.usuario_id === autor).map(mostrarFotos))
  },
  async reportesPublicos() {
    return Promise.all(datos().reportes.map(r => mostrarFotos({ ...r, comentario_incidente: undefined })))
  },
  async todosLosReportes() {
    const { reportes, usuarios } = datos()
    return Promise.all(reportes.map(r => mostrarFotos({
      ...r, usuario_nombre: usuarios.find(u => u.id === r.usuario_id)?.nombre,
      reparado_por_nombre: usuarios.find(u => u.id === r.reparado_por)?.nombre,
    })))
  },
  async marcarReparado(id: number, evidencia?: { foto: File; materiales: string }) {
    const trabajador = perfilActual().id
    let fotoAnterior: string | null = null
    const reparar = (foto: string | null) => modificar(id, r => {
      fotoAnterior = r.reparacion_foto_url
      r.estado = "reparado"
      r.reparado_por = trabajador
      r.reparado_en = new Date().toISOString()
      r.reparacion_confirmada = 0
      r.reparacion_foto_url = foto
      r.reparacion_materiales = evidencia?.materiales || null
      r.en_progreso_por = null
      r.en_progreso_hasta = null
    })
    const reporte = evidencia ? await guardarConFoto(evidencia.foto, reparar) : reparar(null)
    if (fotoAnterior && fotoAnterior !== reporte.reparacion_foto_url) {
      await eliminarFotoLocal(fotoAnterior).catch(() => {})
    }
    return mostrarFotos(reporte)
  },
  async confirmarReparacion(id: number) { return cambiarConfirmacion(id, true) },
  async rechazarReparacion(id: number) { return cambiarConfirmacion(id, false) },
  async reclamarBache(id: number) {
    return mostrarFotos(modificar(id, r => {
      if (r.estado !== "pendiente") throw new Error("El reporte ya se reparó.")
      r.en_progreso_por = perfilActual().id
      r.en_progreso_hasta = new Date(Date.now() + 60000).toISOString()
    }))
  },
  async liberarBache(id: number) {
    modificar(id, r => { r.en_progreso_por = null; r.en_progreso_hasta = null })
    return { ok: true }
  },
  async ruta(origen: Coordenadas, destino: Coordenadas): Promise<Ruta> {
    const distancia = distanciaMetros(origen, destino)
    return { distancia_metros: distancia, duracion_segundos: distancia / 6,
      coordenadas: [[origen.lat, origen.lon], [destino.lat, destino.lon]] }
  },
  async usuarios() {
    if (perfilActual().rol !== "admin") throw new Error("Se requiere una cuenta administradora.")
    return datos().usuarios
  },
  async cambiarRol(id: number, rol: Rol) {
    const actual = perfilActual()
    if (actual.rol !== "admin") throw new Error("Se requiere una cuenta administradora.")
    if (id === actual.id) throw new Error("No podés cambiar tu propio rol.")
    const estado = datos()
    const usuario = estado.usuarios.find(u => u.id === id)
    if (!usuario || Object.values(perfiles).some(p => p.id === id)) {
      throw new Error("Este perfil se usa para entrar en la demo.")
    }
    if (usuario.rol !== rol) {
      usuario.rol = rol
      const credencial = estado.credenciales?.find(c => c.usuario_id === id)
      if (credencial) delete credencial.sesion
      guardar(estado)
    }
    return usuario
  },
}
