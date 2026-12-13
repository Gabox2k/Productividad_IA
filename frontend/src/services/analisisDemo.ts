import type { Categoria, Reporte } from "../types"
import { validarFotoLocal } from "./fotosDemo"

export const urlAnalisisDemo: string = import.meta.env.VITE_ANALISIS_BACHES_URL?.trim() || ""

const detalles = [
  "dimension_estimada", "profundidad_estimada", "ubicacion_en_via", "descripcion", "riesgos", "recomendacion",
] as const
export type AnalisisDemo = Pick<Reporte, "categoria" | "nivel_peligro" | typeof detalles[number]>
const categorias = new Set<Categoria>(["BAJO", "MEDIO", "ALTO", "CRÍTICO", "CRITICO"])
const maxBytes = 1024 * 1024

function convertirAJpeg(canvas: HTMLCanvasElement, calidad: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(foto => {
      if (foto?.type === "image/jpeg") resolve(foto)
      else reject(new Error("No se pudo preparar la foto. Probá con otra imagen."))
    }, "image/jpeg", calidad)
  })
}

async function prepararFoto(archivo: File): Promise<Blob> {
  validarFotoLocal(archivo)
  const url = URL.createObjectURL(archivo)
  const imagen = new Image()
  imagen.src = url
  try {
    await imagen.decode().catch(() => { throw new Error("No se pudo leer la foto. Probá con otra imagen.") })
    const escala = Math.min(1, 1280 / Math.max(imagen.naturalWidth, imagen.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(imagen.naturalWidth * escala))
    canvas.height = Math.max(1, Math.round(imagen.naturalHeight * escala))
    const contexto = canvas.getContext("2d")
    if (!contexto) throw new Error("Este navegador no pudo preparar la foto para el análisis.")
    contexto.fillStyle = "#fff"
    contexto.fillRect(0, 0, canvas.width, canvas.height)
    contexto.drawImage(imagen, 0, 0, canvas.width, canvas.height)
    // El JPEG nuevo contiene sólo los píxeles, sin GPS ni otros metadatos del original.
    let foto = await convertirAJpeg(canvas, 0.82)
    if (foto.size > maxBytes) foto = await convertirAJpeg(canvas, 0.55)
    if (foto.size > maxBytes) throw new Error("La imagen sigue siendo demasiado grande. Elegí otra foto.")
    return foto
  } finally {
    URL.revokeObjectURL(url)
  }
}

function leerAnalisis(datos: unknown): AnalisisDemo {
  const incompleto = "La IA devolvió un análisis incompleto. Volvé a intentar."
  if (!datos || typeof datos !== "object") throw new Error(incompleto)
  const a = datos as Record<string, unknown>
  if (!categorias.has(a.categoria as Categoria) || typeof a.nivel_peligro !== "number" ||
      !Number.isInteger(a.nivel_peligro) || a.nivel_peligro < 1 || a.nivel_peligro > 10) throw new Error(incompleto)
  const analisis = {} as AnalisisDemo
  analisis.categoria = a.categoria as Categoria
  analisis.nivel_peligro = a.nivel_peligro
  for (const campo of detalles) {
    const valor = a[campo]
    if (typeof valor !== "string" || !valor.trim()) throw new Error(incompleto)
    analisis[campo] = valor
  }
  return analisis
}

function mensajeRechazo(codigo: unknown): string {
  switch (codigo) {
    case "SIN_BACHE": return "La IA no identificó un bache en la foto. Probá con otra toma donde se vea la calzada."
    case "CUPO_DIARIO": return "Se agotó el cupo diario de análisis. Podés volver a intentar después de las 21:00 (hora de Paraguay)."
    case "DEMASIADAS_SOLICITUDES": return "Hay demasiadas solicitudes de análisis. Esperá un momento y volvé a intentar."
    case "FOTO_INVALIDA": return "El servicio no pudo leer la foto. Probá con otra imagen."
    case "DATOS_INVALIDOS": return "Faltan la dirección o la ubicación del bache. Revisá el formulario."
    case "BUZON_LLENO": return "Hay muchos reportes esperando que los revise la municipalidad. Probá más tarde."
    default: return "El servicio de análisis no está disponible. Volvé a intentar en unos minutos."
  }
}

// La demo manda el reporte completo: el servicio lo analiza y, si hay un bache,
// lo deja en un buzón compartido del que lo copia el servidor de la municipalidad.
export const urlReportesDemo = urlAnalisisDemo ? new URL("reportes", urlAnalisisDemo).href : ""

export interface DatosReporteDemo {
  direccion: string
  latitud: number
  longitud: number
  comentario?: string | null
}

export async function compartirReporteDemo(archivo: File, datos: DatosReporteDemo): Promise<AnalisisDemo> {
  const formulario = new FormData()
  formulario.append("foto", await prepararFoto(archivo), "bache.jpg")
  formulario.append("direccion", datos.direccion)
  formulario.append("latitud", String(datos.latitud))
  formulario.append("longitud", String(datos.longitud))
  if (datos.comentario?.trim()) formulario.append("comentario", datos.comentario.trim())
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 90_000)
  try {
    const respuesta = await fetch(urlReportesDemo, {
      method: "POST", body: formulario,
      credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal,
    })
    const datos = await respuesta.json().catch(() => null)
    if (!respuesta.ok) throw new Error(mensajeRechazo(datos?.codigo))
    return leerAnalisis(datos?.analisis)
  } catch (error) {
    if (controller.signal.aborted) throw new Error("La IA tardó demasiado en responder. Volvé a intentar.")
    if (error instanceof TypeError) throw new Error("No se pudo conectar con el servicio de análisis. Revisá tu conexión y volvé a intentar.")
    throw error
  } finally {
    window.clearTimeout(timeout)
  }
}
