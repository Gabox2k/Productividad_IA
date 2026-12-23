import { useEffect, useRef, useState, type FormEvent } from "react"
import { Dropzone } from "../components/Dropzone"
import { EstadoAnalisis } from "../components/EstadoAnalisis"
import { ReportMap, type MapPoint } from "../components/ReportMap"
import { SeverityBadge } from "../components/SeverityBadge"
import { api } from "../services/api"
import { archivoDeEjemplo, direccionDemo, esDemo, fotoBache, ubicacionDemo } from "../services/demo"
import { urlAnalisisDemo } from "../services/analisisDemo"
import { validarFotoLocal } from "../services/fotosDemo"
import type { Reporte } from "../types"
import { analizado, enAnalisis } from "../utils/analisis"
import { coordenadasDelGPS, type Coordenadas } from "../utils/distancia"

// Cada cuánto se consulta cómo va el análisis mientras el reporte está en la cola.
const CONSULTA_ANALISIS_MS = 4000

function mensajeErrorGeo(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return "Denegaste el permiso de ubicación. Habilitalo en tu navegador para usar esta opción."
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return "No se pudo determinar tu ubicación actual."
  }
  return "Se agotó el tiempo de espera para obtener tu ubicación. Intentá de nuevo."
}

export function NuevoReporte() {
  const [direccion, setDireccion] = useState("")
  const [archivo, setArchivo] = useState<File | null>(null)
  const [comentarioIncidente, setComentarioIncidente] = useState("")
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resultado, setResultado] = useState<Reporte | null>(null)

  const [ubicacionGPS, setUbicacionGPS] = useState<Coordenadas | null>(null)
  const [geoCargando, setGeoCargando] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)
  const solicitudGPS = useRef(0)
  const usaAnalisisEnLaNube = esDemo && Boolean(urlAnalisisDemo)

  // Mientras la IA no termine, se vuelve a preguntar cada pocos segundos (cada
  // respuesta nueva, o un reintento tras un corte de red, agenda la próxima).
  const idEnAnalisis = resultado && enAnalisis(resultado) ? resultado.id : null
  useEffect(() => {
    if (idEnAnalisis === null) return
    let activo = true
    const temporizador = window.setTimeout(() => {
      api.reporte(idEnAnalisis)
        .then((actualizado) => { if (activo) setResultado(actualizado) })
        // Un corte de red no corta el seguimiento: se vuelve a intentar.
        .catch(() => { if (activo) setResultado((r) => (r ? { ...r } : r)) })
    }, CONSULTA_ANALISIS_MS)
    return () => {
      activo = false
      window.clearTimeout(temporizador)
    }
  }, [idEnAnalisis, resultado])

  function elegirPunto(coords: Coordenadas) {
    solicitudGPS.current++
    setGeoCargando(false)
    setGeoError(null)
    setUbicacionGPS(coords)
    setResultado(null)
  }

  function elegirArchivo(nuevo: File | null) {
    setResultado(null)
    try {
      if (esDemo && nuevo) validarFotoLocal(nuevo)
      setArchivo(nuevo)
      setError(null)
    } catch (err) {
      setArchivo(null)
      setError(err instanceof Error ? err.message : "No se pudo abrir la foto.")
    }
  }

  async function cargarEjemplo() {
    setCargando(true)
    try {
      const foto = await archivoDeEjemplo(fotoBache)
      elegirArchivo(foto)
      elegirPunto(ubicacionDemo)
      setDireccion(direccionDemo)
    } catch {
      setError("No se pudo cargar la foto de ejemplo.")
    } finally {
      setCargando(false)
    }
  }

  function usarMiUbicacion() {
    setGeoError(null)

    if (!navigator.geolocation) {
      setGeoError("Tu navegador no soporta geolocalización.")
      return
    }

    setGeoCargando(true)
    const solicitud = ++solicitudGPS.current
    navigator.geolocation.getCurrentPosition(
      async (posicion) => {
        if (solicitud !== solicitudGPS.current) return
        const coords = coordenadasDelGPS(posicion.coords)
        if (!coords) {
          setGeoCargando(false)
          setGeoError("El GPS devolvió coordenadas inválidas. Volvé a intentar o ingresá la dirección.")
          return
        }
        setUbicacionGPS(coords)
        setResultado(null)
        if (esDemo) {
          setGeoCargando(false)
          return
        }
        // Si Nominatim no devuelve una dirección legible (límite de tasa,
        // corte de red), no debe bloquear el envío: ya tenemos coordenadas
        // GPS precisas, así que se usa un texto de respaldo editable.
        let direccionDetectada: string | null = null
        try {
          const respuesta = await api.direccionActual(coords.lat, coords.lon)
          direccionDetectada = respuesta.direccion
        } catch {
          // no bloqueante
        }
        if (solicitud !== solicitudGPS.current) return
        setDireccion(direccionDetectada || `Ubicación actual (${coords.lat.toFixed(6)}, ${coords.lon.toFixed(6)})`)
        setGeoCargando(false)
      },
      (err) => {
        if (solicitud !== solicitudGPS.current) return
        setGeoCargando(false)
        setGeoError(mensajeErrorGeo(err))
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  async function manejarSubmit(e: FormEvent) {
    e.preventDefault()
    const direccionReporte = direccion.trim() || (esDemo && ubicacionGPS
      ? `Ubicación (${ubicacionGPS.lat.toFixed(6)}, ${ubicacionGPS.lon.toFixed(6)})` : "")
    if (esDemo && !ubicacionGPS) {
      setError("Marcá el bache en el mapa o usá tu ubicación actual.")
      return
    }
    if (!direccionReporte) {
      setError("Indicá la dirección del bache, o usá tu ubicación actual.")
      return
    }
    if (!archivo) {
      setError(esDemo ? "Seleccioná una foto del bache." : "Seleccioná una foto o video del bache.")
      return
    }

    setError(null)
    setResultado(null)
    setCargando(true)
    try {
      const reporte = await api.crearReporte(direccionReporte, archivo, ubicacionGPS ?? undefined, comentarioIncidente.trim())
      setResultado(reporte)
      setDireccion("")
      setArchivo(null)
      setComentarioIncidente("")
      setUbicacionGPS(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar el reporte.")
    } finally {
      setCargando(false)
    }
  }

  const puntoMapa: MapPoint[] = resultado
    ? [{ id: "resultado", lat: resultado.latitud, lon: resultado.longitud, color: "#111827" }]
    : ubicacionGPS
      ? [{ id: "gps", lat: ubicacionGPS.lat, lon: ubicacionGPS.lon, color: "#f59e0b" }]
      : []

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-3xl font-bold text-neutral-900">Reportar un Bache</h1>
      <p className="mt-1 text-neutral-500">
        {esDemo ? "Marcá dónde está el bache y agregá tu foto. El reporte quedará en Mis Reportes en este navegador."
          : "Subí una foto o video y la dirección. El reporte se recibe al instante; después la IA confirma que sea un bache y estima su peligrosidad."}
      </p>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={manejarSubmit} aria-busy={cargando} className="flex flex-col gap-6">
          <div className="rounded-2xl border border-neutral-200 bg-white p-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-neutral-900">Dirección</h2>
              <button
                type="button"
                onClick={usarMiUbicacion}
                disabled={geoCargando || cargando}
                className="flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-60"
              >
                📍 {geoCargando ? "Buscando ubicación…" : "Usar mi ubicación actual"}
              </button>
            </div>
            <input
              type="text"
              aria-label="Dirección del bache"
              value={direccion}
              disabled={cargando}
              onChange={(e) => {
                setDireccion(e.target.value)
                if (!esDemo) setUbicacionGPS(null)
              }}
              placeholder={esDemo ? "Calle o referencia (opcional)" : "Calle, número, ciudad"}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
            {ubicacionGPS && (
              <p className="mt-2 text-xs font-medium text-amber-700">
                {esDemo ? `Ubicación elegida: ${ubicacionGPS.lat.toFixed(5)}, ${ubicacionGPS.lon.toFixed(5)}` : "📍 Se va a usar tu ubicación GPS exacta para este reporte."}
              </p>
            )}
            {geoError && <p className="mt-2 text-xs text-red-600">{geoError}</p>}
            {esDemo && <>
              <p className="mt-3 text-xs text-neutral-600">Tocá el mapa para ubicar el bache. Con el teclado, mové el mapa con las flechas y presioná Enter.</p>
              <div inert={cargando} className="mt-2 h-56 overflow-hidden rounded-xl">
                <ReportMap puntos={puntoMapa} alElegirPunto={elegirPunto} />
              </div>
            </>}
          </div>

          <div inert={cargando} className="rounded-2xl border border-neutral-200 bg-white p-6">
            <h2 className="mb-3 text-sm font-semibold text-neutral-900">{esDemo ? "Foto del bache" : "Foto o video del bache"}</h2>
            <Dropzone archivo={archivo} onArchivo={elegirArchivo} soloFoto={esDemo} />
            {usaAnalisisEnLaNube && <p className="mt-3 text-sm text-neutral-600">
              Al enviar, Cloudflare recibe una copia reducida de la foto, la ubicación, la dirección y el comentario.
              Si detecta un bache, el reporte se comparte con el equipo de reparación de la municipalidad.
            </p>}
            {esDemo && !archivo && <button type="button" onClick={cargarEjemplo}
              className="mt-3 text-xs font-medium text-neutral-600 underline">Usar foto y ubicación de ejemplo</button>}
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-6">
            <label htmlFor="comentario-incidente" className="block text-sm font-semibold text-neutral-900">
              Daños al vehículo o accidente (opcional)
            </label>
            <p id="ayuda-incidente" className="mt-1 text-xs text-neutral-500">
              {esDemo ? (usaAnalisisEnLaNube ? "Podés contar qué pasó. El comentario viaja con tu reporte al equipo de reparación."
                : "Podés contar qué pasó. El comentario queda guardado con tu reporte en este navegador.")
                : "Si el bache causó un incidente, contá qué pasó. Solo vos y el personal que gestiona los reportes podrán leerlo."}
            </p>
            <textarea
              id="comentario-incidente"
              aria-describedby="ayuda-incidente limite-incidente"
              value={comentarioIncidente}
              onChange={(e) => setComentarioIncidente(e.target.value)}
              maxLength={500}
              rows={3}
              disabled={cargando}
              className="mt-3 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
            <p id="limite-incidente" className="mt-1 text-right text-xs text-neutral-500">
              {comentarioIncidente.length}/500 caracteres
            </p>
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={cargando || geoCargando}
            className="rounded-lg bg-amber-400 px-4 py-3 text-sm font-bold text-neutral-900 transition-colors hover:bg-amber-300 disabled:opacity-60"
          >
            {cargando ? "Enviando…" : usaAnalisisEnLaNube ? "Analizar y guardar reporte" : esDemo ? "Guardar reporte" : "Enviar reporte"}
          </button>
        </form>

        <div className="flex flex-col gap-6">
          {!esDemo && <div className="h-64 overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <ReportMap puntos={puntoMapa} />
          </div>}

          {resultado && !analizado(resultado) && (
            <div className="rounded-2xl border border-neutral-200 bg-white p-6">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 role="status" className="text-sm font-semibold text-neutral-900">
                  {enAnalisis(resultado) ? "Reporte recibido" : "Resultado del análisis"}
                </h2>
                <EstadoAnalisis reporte={resultado} />
              </div>
              <p className="text-sm text-neutral-600">
                {enAnalisis(resultado)
                  ? "La IA lo está revisando, por orden de llegada. Podés seguir usando la app: el resultado también queda en Mis Reportes."
                  : resultado.analisis_estado === "rechazado"
                    ? "La IA no encontró un bache en la foto, así que el reporte no se publicó. Si te parece un error, probá con otra foto más cerca y con buena luz."
                    : "No se pudo analizar el archivo. Probá de nuevo con otra foto."}
              </p>
            </div>
          )}

          {resultado && analizado(resultado) && (
            <div className="rounded-2xl border border-neutral-200 bg-white p-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 role="status" className="text-sm font-semibold text-neutral-900">{esDemo ? "Reporte guardado" : "Resultado del análisis"}</h2>
                <SeverityBadge categoria={resultado.categoria} nivel={resultado.nivel_peligro} />
              </div>
              {esDemo && resultado.archivo_url && <img src={resultado.archivo_url} alt="Foto del reporte guardado" className="mb-3 max-h-60 rounded-lg object-contain" />}
              {esDemo && resultado.archivo_url === fotoBache && <p className="mb-3 text-sm text-neutral-600">Análisis simulado de la foto de ejemplo.</p>}
              <dl className="flex flex-col gap-2 text-sm">
                <Fila etiqueta="Dirección" valor={resultado.direccion} />
                <Fila etiqueta="Incidente reportado" valor={resultado.comentario_incidente ?? null} />
                <Fila etiqueta="Tamaño estimado" valor={resultado.dimension_estimada} />
                <Fila etiqueta="Profundidad estimada" valor={resultado.profundidad_estimada} />
                <Fila etiqueta="Ubicación en la vía" valor={resultado.ubicacion_en_via} />
                <Fila etiqueta="Descripción" valor={resultado.descripcion} />
                <Fila etiqueta="Riesgos" valor={resultado.riesgos} />
                <Fila etiqueta="Recomendación" valor={resultado.recomendacion} />
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Fila({ etiqueta, valor }: { etiqueta: string; valor: string | null }) {
  if (!valor) return null
  return (
    <div className="flex flex-col gap-0.5 border-t border-neutral-100 pt-2 first:border-t-0 first:pt-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-neutral-400">{etiqueta}</dt>
      <dd className="whitespace-pre-line [overflow-wrap:anywhere] text-neutral-700">{valor}</dd>
    </div>
  )
}
