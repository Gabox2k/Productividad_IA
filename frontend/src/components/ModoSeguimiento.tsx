import { useEffect, useEffectEvent, useMemo, useState } from "react"
import { api } from "../services/api"
import { esDemo } from "../services/demo"
import type { Reporte, Ruta } from "../types"
import { distanciaMetros, type Coordenadas } from "../utils/distancia"
import { FinalizarReparacion } from "./FinalizarReparacion"
import { ComentarioIncidente } from "./ComentarioIncidente"
import { ReportMap, type EnfoqueMapa, type MapPoint } from "./ReportMap"
import { SeverityBadge } from "./SeverityBadge"

// No recalcular la ruta en cada actualización de GPS (llega cada pocos
// segundos): solo cuando cambia el bache objetivo, o cuando el trabajador se
// desplazó lo suficiente y pasó un mínimo de tiempo. Mismo espíritu que el
// límite de 1 req/seg de Nominatim, para no saturar el servidor de OSRM.
const UMBRAL_DESPLAZAMIENTO_M = 40
const INTERVALO_MIN_RUTA_MS = 8000
const REINTENTO_RUTA_MS = 30000

// Cada cuánto se renueva el reclamo de "en progreso" del bache objetivo
// mientras siga siéndolo (bien por debajo del TTL de 60s del backend, para
// tolerar algún pedido perdido sin que el reclamo expire de verdad).
const INTERVALO_RECLAMO_MS = 20000

function estaReclamadoPorOtro(reporte: Reporte, usuarioId: number) {
  return (
    reporte.en_progreso_por != null &&
    reporte.en_progreso_por !== usuarioId &&
    reporte.en_progreso_hasta != null &&
    new Date(reporte.en_progreso_hasta).getTime() > Date.now()
  )
}

const COLOR_CATEGORIA: Record<string, string> = {
  BAJO: "#16a34a",
  MEDIO: "#f59e0b",
  ALTO: "#dc2626",
  "CRÍTICO": "#9333ea",
  CRITICO: "#9333ea",
}
const COLOR_REPARADO = "#a3a3a3"

function colorDe(reporte: Reporte) {
  if (reporte.estado === "reparado") return COLOR_REPARADO
  return COLOR_CATEGORIA[(reporte.categoria || "").toUpperCase()] || "#4a90e2"
}

function formatearDistancia(metros: number) {
  if (metros >= 1000) return `${(metros / 1000).toFixed(1)} km`
  return `${Math.round(metros)} m`
}

function formatearDuracion(segundos: number) {
  const minutos = Math.round(segundos / 60)
  return minutos < 1 ? "menos de 1 min" : `${minutos} min`
}

function useRutaAlBache(ubicacion: Coordenadas | null, bache: Reporte | null) {
  const id = bache?.id
  const lat = bache?.latitud
  const lon = bache?.longitud
  const hayUbicacion = ubicacion !== null
  const leerUbicacion = useEffectEvent(() => ubicacion)
  const [intento, setIntento] = useState(0)
  const solicitud = useMemo(() => {
    if (!hayUbicacion || id === undefined || lat === undefined || lon === undefined) return null
    return { id, destino: { lat, lon }, intento }
  }, [id, lat, lon, hayUbicacion, intento])
  const [respuesta, setRespuesta] = useState<{
    solicitud: NonNullable<typeof solicitud>
    ruta: Ruta | null
    error: string | null
  } | null>(null)

  useEffect(() => {
    if (!solicitud) return
    const actual = solicitud
    const controlador = new AbortController()
    let ultimoOrigen: Coordenadas | null = null
    let temporizador: ReturnType<typeof setTimeout>

    // Cada consulta termina antes de programar la siguiente. Los eventos de
    // GPS y el refresco de reportes no interrumpen una ruta al mismo bache.
    async function actualizar() {
      const origen = leerUbicacion()
      let espera = INTERVALO_MIN_RUTA_MS
      if (origen && (!ultimoOrigen || distanciaMetros(origen, ultimoOrigen) >= UMBRAL_DESPLAZAMIENTO_M)) {
        try {
          const ruta = await api.ruta(origen, actual.destino, controlador.signal)
          if (controlador.signal.aborted) return
          ultimoOrigen = origen
          setRespuesta({ solicitud: actual, ruta, error: null })
        } catch (err) {
          if (controlador.signal.aborted) return
          ultimoOrigen = null
          espera = REINTENTO_RUTA_MS
          setRespuesta({ solicitud: actual, ruta: null, error: err instanceof Error ? err.message : "No se pudo calcular la ruta." })
        }
      }
      temporizador = setTimeout(actualizar, espera)
    }
    void actualizar()
    return () => {
      controlador.abort()
      clearTimeout(temporizador)
    }
  }, [solicitud])

  const actual = respuesta?.solicitud === solicitud ? respuesta : null
  return { ruta: actual?.ruta, errorRuta: actual?.error, reintentar: () => setIntento(i => i + 1) }
}

export function ModoSeguimiento({
  reportes,
  usuarioId,
  ubicacion,
  errorUbicacion,
  cargando,
  error,
  onCambio,
}: {
  reportes: Reporte[]
  usuarioId: number
  ubicacion: Coordenadas | null
  errorUbicacion: string | null
  cargando: boolean
  error: string | null
  onCambio: () => void
}) {
  // Bache sobre el que está cargando la constancia de reparación. Se guarda
  // el reporte entero y no solo un booleano: el polling y el GPS pueden
  // cambiar el objetivo mientras el formulario está abierto, y la
  // reparación tiene que registrarse contra el bache que el trabajador
  // realmente reparó.
  const [reparando, setReparando] = useState<Reporte | null>(null)
  // Bache que se tocó en el panel lateral para ubicarlo en el mapa.
  const [enfoque, setEnfoque] = useState<EnfoqueMapa | null>(null)

  // Los que otro trabajador ya tiene reclamados (con reclamo vigente) no
  // entran en el pool: ni como objetivo ni en la cola de este trabajador.
  const pendientes = reportes.filter((r) => r.estado === "pendiente" && !estaReclamadoPorOtro(r, usuarioId))
  const pendientesOrdenados = ubicacion
    ? [...pendientes].sort(
        (a, b) =>
          distanciaMetros(ubicacion, { lat: a.latitud, lon: a.longitud }) -
          distanciaMetros(ubicacion, { lat: b.latitud, lon: b.longitud })
      )
    : pendientes

  const bacheObjetivo = pendientesOrdenados[0] ?? null
  const cola = pendientesOrdenados.slice(1)
  const { ruta, errorRuta, reintentar } = useRutaAlBache(ubicacion, bacheObjetivo)

  // Reclama el bache objetivo apenas se elige, y renueva el reclamo mientras
  // siga siéndolo. Si el reclamo falla (otro trabajador se lo llevó primero),
  // se refresca de inmediato para recalcular el objetivo con datos frescos en
  // vez de esperar al próximo polling. Al soltar el objetivo (cambió o se
  // desmontó el componente) se libera el reclamo para no bloquearlo de más.
  //
  // Deps intencionalmente en `bacheObjetivo?.id` y no en el objeto completo:
  // `reportes` es un array nuevo en cada refresco (polling), así que el
  // objeto cambia de referencia aunque sea el mismo bache. Si este efecto
  // dependiera del objeto, cada refresco liberaría y volvería a reclamar el
  // mismo bache, abriendo una ventana en la que otro trabajador podría
  // robárselo entre medio.
  useEffect(() => {
    if (!bacheObjetivo) return

    const id = bacheObjetivo.id
    const reclamar = () => api.reclamarBache(id).catch(() => onCambio())
    reclamar()
    const intervalo = setInterval(reclamar, INTERVALO_RECLAMO_MS)

    return () => {
      clearInterval(intervalo)
      api.liberarBache(id).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bacheObjetivo?.id])

  function reparacionRegistrada() {
    setReparando(null)
    onCambio()
  }

  const puntos: MapPoint[] = reportes.map((r) => ({
    id: r.id,
    lat: r.latitud,
    lon: r.longitud,
    color: colorDe(r),
    destacado: r.id === bacheObjetivo?.id,
    popup: (
      <div className="flex flex-col gap-1.5 text-sm">
        <strong className="text-neutral-900">{r.direccion}</strong>
        <SeverityBadge categoria={r.categoria} nivel={r.nivel_peligro} />
        {r.id === bacheObjetivo?.id && <span className="text-xs font-semibold text-amber-700">Tu bache objetivo</span>}
        <ComentarioIncidente comentario={r.comentario_incidente} />
      </div>
    ),
  }))

  return (
    <div className="flex flex-col lg:h-full">
      {reparando && (
        <FinalizarReparacion
          reporte={reparando}
          onListo={reparacionRegistrada}
          onCancelar={() => setReparando(null)}
        />
      )}

      <div className="mb-4">
        <h1 className="text-3xl font-bold text-neutral-900">Reportes a Reparar</h1>
        <p className="mt-1 text-neutral-500">
          {pendientes.length} bache(s) pendiente(s). Se prioriza automáticamente el más cercano a tu posición.
        </p>
      </div>

      {errorUbicacion && <p className="mb-4 text-sm text-neutral-500">📍 {errorUbicacion}</p>}

      <div className="grid grid-cols-1 gap-6 lg:min-h-80 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-1">
        <div className="h-[min(55dvh,420px)] overflow-hidden rounded-2xl border border-neutral-200 bg-white lg:h-auto">
          {!cargando && (
            <ReportMap
              key={bacheObjetivo?.id ?? "sin-objetivo"}
              puntos={puntos}
              miUbicacion={ubicacion}
              ruta={ruta?.coordenadas}
              centrarEnMiUbicacion
              errorUbicacion={errorUbicacion}
              enfoque={enfoque}
            />
          )}
        </div>

        <div className="min-w-0 space-y-4 lg:overflow-y-auto">
          <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <div className="border-b border-neutral-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-neutral-900">Bache objetivo</h2>
            </div>
            <div className="p-4">
              {cargando ? (
                <p className="text-sm text-neutral-500">Cargando…</p>
              ) : error ? (
                <p className="text-sm text-red-600">{error}</p>
              ) : !bacheObjetivo ? (
                <p className="text-sm text-neutral-500">No hay baches pendientes. ¡Todo reparado! 🎉</p>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <button
                    onClick={() =>
                      setEnfoque({ id: bacheObjetivo.id, lat: bacheObjetivo.latitud, lon: bacheObjetivo.longitud })
                    }
                    title="Ver este bache en el mapa"
                    className="text-left text-sm font-bold text-neutral-900 underline-offset-2 hover:text-amber-700 hover:underline"
                  >
                    📍 {bacheObjetivo.direccion}
                  </button>
                  <SeverityBadge categoria={bacheObjetivo.categoria} nivel={bacheObjetivo.nivel_peligro} />
                  <ComentarioIncidente comentario={bacheObjetivo.comentario_incidente} />
                  {bacheObjetivo.archivo_tipo === "video" ? (
                    <video src={bacheObjetivo.archivo_url ?? undefined} controls className="mt-1 max-w-full rounded-lg" />
                  ) : (
                    <img src={bacheObjetivo.archivo_url ?? undefined} alt="Bache" className="mt-1 max-w-full rounded-lg" />
                  )}
                  {ruta && (
                    <p className="text-sm font-semibold text-blue-700">
                      {esDemo ? `Recorrido simulado · ${formatearDistancia(ruta.distancia_metros)} en línea recta`
                        : `${formatearDistancia(ruta.distancia_metros)} por calles · ${formatearDuracion(ruta.duracion_segundos)} en auto`}
                    </p>
                  )}
                  {ubicacion && !ruta && !errorRuta && (
                    <p role="status" className="text-xs text-neutral-500">Calculando recorrido por calles…</p>
                  )}
                  {errorRuta && (
                    <div className="text-xs">
                      <p role="status" className="text-red-600">{errorRuta}</p>
                      <button type="button" onClick={reintentar} className="mt-1 font-semibold underline">
                        Volver a calcular la ruta
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => setReparando(bacheObjetivo)}
                    className="mt-1 rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800"
                  >
                    Marcar como reparado
                  </button>
                  <p className="text-xs text-neutral-400">
                    {esDemo ? "La demo incluye una foto de la reparación y los materiales usados."
                      : "Vas a tener que adjuntar la foto del bache reparado y qué materiales usaste."}
                  </p>
                </div>
              )}
            </div>
          </div>

          {cola.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white">
              <div className="border-b border-neutral-200 px-5 py-4">
                <h2 className="text-sm font-semibold text-neutral-900">Cola de baches</h2>
              </div>
              <div>
                {cola.map((r) => (
                  <div key={r.id} className="border-b border-neutral-100 p-4 last:border-0">
                    <button
                      onClick={() => setEnfoque({ id: r.id, lat: r.latitud, lon: r.longitud })}
                      title="Ver este bache en el mapa"
                      className="text-left text-sm font-bold text-neutral-900 underline-offset-2 hover:text-amber-700 hover:underline"
                    >
                      📍 {r.direccion}
                    </button>
                    <p className="my-2">
                      <SeverityBadge categoria={r.categoria} nivel={r.nivel_peligro} />
                    </p>
                    {ubicacion && (
                      <p className="text-xs text-neutral-500">
                        A {formatearDistancia(distanciaMetros(ubicacion, { lat: r.latitud, lon: r.longitud }))} de tu posición
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
