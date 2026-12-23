import L from "leaflet"
import { esDemo } from "../services/demo"
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react"
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet"
import type { Coordenadas } from "../utils/distancia"

export interface MapPoint {
  id: string | number
  lat: number
  lon: number
  color?: string
  popup?: ReactNode
  // Bache objetivo del modo seguimiento del trabajador: se dibuja más grande
  // para distinguirlo del resto de los puntos en el mapa.
  destacado?: boolean
}

// Bache al que hay que llevar el mapa. Cada click arma un objeto nuevo aunque
// sea el mismo bache: así volver a tocarlo devuelve el mapa ahí después de
// que el usuario lo movió a mano.
export interface EnfoqueMapa {
  id: string | number
  lat: number
  lon: number
}

function SeleccionarPunto({ alElegir, punto }: {
  alElegir: (coords: Coordenadas) => void
  punto?: MapPoint
}) {
  function elegir(punto: L.LatLng) {
    const { lat, lng } = punto.wrap()
    alElegir({ lat, lon: lng })
  }
  const mapa = useMapEvents({
    click: (evento) => elegir(evento.latlng),
    keydown: ({ originalEvent }) => {
      if (originalEvent.key === "Enter" && originalEvent.target === mapa.getContainer()) {
        originalEvent.preventDefault()
        elegir(mapa.getCenter())
      }
    },
  })
  const lat = punto?.lat
  const lon = punto?.lon
  useEffect(() => {
    if (lat !== undefined && lon !== undefined && !mapa.getBounds().contains([lat, lon])) {
      mapa.setView([lat, lon], 15)
    }
  }, [mapa, lat, lon])
  return null
}

const ASUNCION: [number, number] = [-25.2637, -57.5759]
// Zoom de calle: se entra viendo la cuadra, no la ciudad entera.
const ZOOM_MI_UBICACION = 16
// Al saltar a un bache puntual se entra más cerca todavía, pero sin alejar el
// mapa si el usuario ya estaba mirando de más cerca.
const ZOOM_ENFOQUE = 17
const COLOR_DEFAULT = "#f59e0b"
const COLOR_MI_UBICACION = "#2563eb"
const ESTILO_MI_UBICACION = { color: "#ffffff", fillColor: COLOR_MI_UBICACION, fillOpacity: 1, weight: 3 }

function estiloDe(punto: MapPoint) {
  return {
    color: punto.color || COLOR_DEFAULT,
    fillColor: punto.color || COLOR_DEFAULT,
    fillOpacity: 0.8,
    weight: punto.destacado ? 4 : 2,
  }
}

function AjustarVista({
  puntos,
  miUbicacion,
  centrarEnMiUbicacion,
  errorUbicacion,
}: {
  puntos: [number, number][]
  miUbicacion?: Coordenadas | null
  centrarEnMiUbicacion?: boolean
  errorUbicacion?: string | null
}) {
  const mapa = useMap()
  const yaAjustado = useRef(false)

  useEffect(() => {
    if (yaAjustado.current) return

    if (centrarEnMiUbicacion && miUbicacion) {
      mapa.setView([miUbicacion.lat, miUbicacion.lon], ZOOM_MI_UBICACION)
      yaAjustado.current = true
      return
    }

    // El GPS tarda unos segundos en responder y los reportes casi siempre
    // llegan antes. Sin esta espera, el encuadre de abajo se haría con los
    // puntos solos (mostrando medio mundo si hay un reporte lejano), daría la
    // vista por ajustada, y el mapa ya nunca se movería a la posición del
    // usuario cuando por fin llegara. Si la ubicación falla o la deniegan,
    // errorUbicacion corta la espera y se cae al encuadre de los reportes.
    if (centrarEnMiUbicacion && !errorUbicacion) return

    const todos: [number, number][] = miUbicacion ? [...puntos, [miUbicacion.lat, miUbicacion.lon]] : puntos
    if (todos.length === 0) return

    if (todos.length === 1) {
      mapa.setView(todos[0], 15)
    } else {
      mapa.fitBounds(L.latLngBounds(todos), { padding: [30, 30], maxZoom: 15 })
    }
    yaAjustado.current = true
    // El ajuste solo debe ocurrir una vez, al llegar los primeros datos: si
    // corriera en cada actualización (polling, GPS en vivo), el mapa
    // saltaría solo mientras el usuario lo está mirando o navegando.
  }, [mapa, puntos, miUbicacion, centrarEnMiUbicacion, errorUbicacion])

  return null
}

function EncuadrarRuta({
  ruta,
  objetivo,
  miUbicacion,
  enfoque,
}: {
  ruta?: [number, number][]
  objetivo: MapPoint
  miUbicacion?: Coordenadas | null
  enfoque?: EnfoqueMapa | null
}) {
  const mapa = useMap()
  const vistaElegida = useRef(false)
  const enfoqueInicial = useRef(enfoque)

  useEffect(() => {
    // Si ya está explorando el mapa mientras se calcula, conservá su vista.
    const contenedor = mapa.getContainer()
    const conservarVista = () => { vistaElegida.current = true }
    const eventos = ["pointerdown", "wheel", "keydown"]
    for (const evento of eventos) contenedor.addEventListener(evento, conservarVista, true)
    return () => {
      for (const evento of eventos) contenedor.removeEventListener(evento, conservarVista, true)
    }
  }, [mapa])

  useEffect(() => {
    if (vistaElegida.current || enfoque !== enfoqueInicial.current || !ruta || ruta.length < 2) return
    vistaElegida.current = true
    const limites = L.latLngBounds(ruta).extend([objetivo.lat, objetivo.lon])
    if (miUbicacion) limites.extend([miUbicacion.lat, miUbicacion.lon])
    mapa.fitBounds(limites, { padding: [30, 30], maxZoom: ZOOM_ENFOQUE })
  }, [mapa, ruta, objetivo, miUbicacion, enfoque])

  return null
}

// Lleva el mapa al bache que se tocó en la lista lateral.
function EnfocarPunto({
  enfoque,
  marcadores,
}: {
  enfoque?: EnfoqueMapa | null
  marcadores: RefObject<Map<string | number, L.CircleMarker>>
}) {
  const mapa = useMap()
  // `undefined` = este mapa todavía no corrió el efecto ni una vez.
  const ultimoAplicado = useRef<EnfoqueMapa | null | undefined>(undefined)

  useEffect(() => {
    // En el primer render de cada mapa manda el encuadre inicial de
    // AjustarVista: se toma el enfoque que haya como ya aplicado y no se
    // vuela a ningún lado. Sin esto, un mapa que se vuelve a montar (el del
    // trabajador se remonta al cambiar de bache objetivo) saltaría al último
    // bache tocado en vez de quedarse en la posición del trabajador.
    //
    // Se compara contra el último enfoque aplicado en lugar de contar
    // montajes porque StrictMode corre este efecto dos veces seguidas en
    // desarrollo, y un simple "ya me monté" daría el vuelo por bueno en la
    // segunda corrida.
    if (ultimoAplicado.current === undefined) {
      ultimoAplicado.current = enfoque ?? null
      return
    }
    if (!enfoque || enfoque === ultimoAplicado.current) return
    ultimoAplicado.current = enfoque

    const marcador = marcadores.current.get(enfoque.id)
    // El popup se abre recién al terminar el vuelo: si se abriera antes, su
    // autoPan tironearía del mapa contra la animación.
    const abrirPopup = () => marcador?.openPopup()
    mapa.once("moveend", abrirPopup)
    mapa.flyTo([enfoque.lat, enfoque.lon], Math.max(mapa.getZoom(), ZOOM_ENFOQUE), { duration: 0.8 })

    return () => {
      mapa.off("moveend", abrirPopup)
    }
  }, [mapa, enfoque, marcadores])

  return null
}

export function ReportMap({
  puntos,
  miUbicacion,
  centrarEnMiUbicacion,
  // Solo para saber cuándo dejar de esperar al GPS: si no llegó la ubicación
  // pero tampoco hay error, todavía puede llegar.
  errorUbicacion,
  enfoque,
  ruta,
  alElegirPunto,
}: {
  puntos: MapPoint[]
  miUbicacion?: Coordenadas | null
  centrarEnMiUbicacion?: boolean
  errorUbicacion?: string | null
  enfoque?: EnfoqueMapa | null
  ruta?: [number, number][]
  alElegirPunto?: (coords: Coordenadas) => void
}) {
  const coords = useMemo<[number, number][]>(() => puntos.map((p) => [p.lat, p.lon]), [puntos])
  const objetivo = puntos.find((p) => p.destacado)
  const marcadores = useRef(new Map<string | number, L.CircleMarker>())

  // react-leaflet compara `center` y `pathOptions` por referencia: si cambian,
  // le pega un setLatLng/setStyle al marcador de Leaflet. Como los padres
  // rearman la lista de puntos en cada render (polling, GPS), pasarle
  // `center={[p.lat, p.lon]}` directo significaba reposicionar todos los
  // marcadores en cada render aunque ninguno se hubiera movido.
  //
  // Eso no era solo trabajo al pedo: setLatLng dispara el evento "move" de
  // Leaflet, que reacomoda el popup abierto del marcador. Si justo había uno
  // abriéndose o cerrándose, Leaflet entraba a _adjustPan con el mapa del
  // popup ya en null y tiraba un TypeError que se llevaba puesta toda la app
  // (pantalla en blanco). Manteniendo las referencias estables mientras las
  // coordenadas y el estilo no cambien, Leaflet solo se toca cuando de verdad
  // cambió algo.
  const firma = puntos.map((p) => `${p.id}:${p.lat}:${p.lon}:${p.color ?? ""}:${p.destacado ? 1 : 0}`).join("|")
  const centros = useMemo(
    () => new Map(puntos.map((p) => [p.id, [p.lat, p.lon] as [number, number]])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firma]
  )
  const estilos = useMemo(
    () => new Map(puntos.map((p) => [p.id, estiloDe(p)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firma]
  )
  const miLat = miUbicacion?.lat
  const miLon = miUbicacion?.lon
  const centroMiUbicacion = useMemo<[number, number] | null>(
    () => (miLat !== undefined && miLon !== undefined ? [miLat, miLon] : null),
    [miLat, miLon]
  )

  return (
    <MapContainer center={ASUNCION} zoom={12} zoomAnimation={!esDemo} className="h-full w-full">
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {alElegirPunto && <SeleccionarPunto alElegir={alElegirPunto} punto={puntos[0]} />}
      <AjustarVista
        puntos={coords}
        miUbicacion={miUbicacion}
        centrarEnMiUbicacion={centrarEnMiUbicacion}
        errorUbicacion={errorUbicacion}
      />
      {objetivo && (
        <EncuadrarRuta key={objetivo.id} ruta={ruta} objetivo={objetivo} miUbicacion={miUbicacion} enfoque={enfoque} />
      )}
      <EnfocarPunto enfoque={enfoque} marcadores={marcadores} />
      {ruta && ruta.length > 1 && (
        <Polyline positions={ruta} pathOptions={{ color: COLOR_MI_UBICACION, weight: 5, opacity: 0.75 }} />
      )}
      {puntos.map((p) => (
        <CircleMarker
          key={p.id}
          ref={(marcador) => {
            if (marcador) marcadores.current.set(p.id, marcador)
            else marcadores.current.delete(p.id)
          }}
          center={centros.get(p.id) ?? [p.lat, p.lon]}
          radius={p.destacado ? 14 : 9}
          pathOptions={estilos.get(p.id) ?? estiloDe(p)}
        >
          {p.popup && <Popup minWidth={220}>{p.popup}</Popup>}
        </CircleMarker>
      ))}
      {centroMiUbicacion && (
        <CircleMarker center={centroMiUbicacion} radius={8} pathOptions={ESTILO_MI_UBICACION}>
          <Popup minWidth={120}>Tu ubicación</Popup>
        </CircleMarker>
      )}
    </MapContainer>
  )
}
