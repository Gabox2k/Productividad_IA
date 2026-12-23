const axios = require("axios")

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
// Nominatim pide un User-Agent que identifique la aplicación y un contacto.
// Con NOMINATIM_USER_AGENT se puede poner el del despliegue real.
const USER_AGENT = process.env.NOMINATIM_USER_AGENT?.trim() || "AnalizadorDeBaches/1.0 (uso local)"

// Los servidores públicos de Nominatim y OSRM admiten como máximo una consulta
// por segundo y bloquean a quien se pasa. Cada servicio tiene su propia fila:
// las consultas esperan su turno en vez de salir todas juntas.
const INTERVALO_MS = Number(process.env.GEO_INTERVALO_MS ?? 1100)
const MAX_EN_ESPERA = 30

function crearFila(intervaloMs) {
  let proximoTurno = 0
  let cadena = Promise.resolve()
  let enEspera = 0

  return function enFila(tarea) {
    if (enEspera >= MAX_EN_ESPERA) {
      return Promise.reject(new Error("El servicio de mapas está saturado. Intentá de nuevo en unos segundos."))
    }
    enEspera++
    const turno = cadena.then(async () => {
      const espera = proximoTurno - Date.now()
      if (espera > 0) await new Promise((resolve) => setTimeout(resolve, espera))
      proximoTurno = Date.now() + intervaloMs
    })
    cadena = turno
    return turno.then(tarea).finally(() => { enEspera-- })
  }
}

const filaNominatim = crearFila(INTERVALO_MS)
const filaOsrm = crearFila(INTERVALO_MS)

// Caché en memoria con vencimiento: la misma dirección (o casi la misma
// posición GPS) se consulta una sola vez. Cuando se llena, se descarta la
// entrada usada hace más tiempo.
function crearCache({ maximo, duracionMs }) {
  const entradas = new Map()
  return {
    obtener(clave) {
      const entrada = entradas.get(clave)
      if (!entrada) return undefined
      if (entrada.vence < Date.now()) {
        entradas.delete(clave)
        return undefined
      }
      entradas.delete(clave)
      entradas.set(clave, entrada)
      return entrada.valor
    },
    guardar(clave, valor, duracion = duracionMs) {
      entradas.delete(clave)
      entradas.set(clave, { valor, vence: Date.now() + duracion })
      if (entradas.size > maximo) entradas.delete(entradas.keys().next().value)
    },
    vaciar() {
      entradas.clear()
    },
  }
}

const UNA_HORA = 60 * 60 * 1000
const cacheDirecciones = crearCache({ maximo: 5000, duracionMs: 7 * 24 * UNA_HORA })
const cacheInversa = crearCache({ maximo: 5000, duracionMs: 7 * 24 * UNA_HORA })

// Lo que se consultó más de una vez con distinta escritura ("Av.  Mcal López"
// y "av. mcal lópez") comparte la misma entrada.
function claveDireccion(direccion) {
  return direccion.trim().toLowerCase().replace(/\s+/g, " ")
}

// 4 decimales son unos 11 metros: alcanza para una dirección de calle.
function claveCoordenadas(lat, lon) {
  return `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`
}

function leerGrados(valor) {
  if (typeof valor === "number") return valor
  if (typeof valor !== "string") return NaN
  const texto = valor.trim()
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(texto) ? Number(texto) : NaN
}

function leerCoordenadas(latitud, longitud) {
  const lat = leerGrados(latitud)
  const lon = leerGrados(longitud)
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return null
  return { lat, lon }
}

// Nominatim (OpenStreetMap) es gratuito y no requiere API key, pero exige un
// User-Agent identificable y un máximo de 1 solicitud por segundo.
async function geocodificarDireccion(direccion) {
  const clave = claveDireccion(direccion)
  const guardado = cacheDirecciones.obtener(clave)
  if (guardado !== undefined) return guardado

  const respuesta = await filaNominatim(() => axios.get(NOMINATIM_URL, {
    // countrycodes acota los resultados a Paraguay: sin esto, direcciones
    // ambiguas o cortas ("España") pueden geocodificarse en otro país.
    params: { q: direccion, format: "json", limit: 1, countrycodes: "py" },
    headers: { "User-Agent": USER_AGENT },
    timeout: 15000,
  }))

  const resultado = respuesta.data?.[0]
  const ubicacion = resultado ? leerCoordenadas(resultado.lat, resultado.lon) : null
  // Un "no encontrada" se recuerda menos tiempo, por si OpenStreetMap la agrega.
  cacheDirecciones.guardar(clave, ubicacion, ubicacion ? undefined : UNA_HORA)
  return ubicacion
}

// Geocodificación inversa: convierte coordenadas GPS (del celular) en una
// dirección legible para pre-completar el formulario de reporte.
async function direccionDesdeCoordenadas(lat, lon) {
  const clave = claveCoordenadas(lat, lon)
  const guardado = cacheInversa.obtener(clave)
  if (guardado !== undefined) return guardado

  const respuesta = await filaNominatim(() => axios.get(NOMINATIM_REVERSE_URL, {
    params: { lat, lon, format: "json", zoom: 18 },
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "es" },
    timeout: 15000,
  }))

  const direccion = respuesta.data?.display_name || null
  cacheInversa.guardar(clave, direccion, direccion ? undefined : UNA_HORA)
  return direccion
}

// OSRM (Open Source Routing Machine), servidor demo público: gratuito y sin
// API key, igual que Nominatim. Perfil "driving" porque el personal de
// mantenimiento se traslada en vehículo entre baches.
async function obtenerRuta(origen, destino) {
  const coordenadas = `${origen.lon},${origen.lat};${destino.lon},${destino.lat}`
  const respuesta = await filaOsrm(() => axios.get(`${OSRM_URL}/${coordenadas}`, {
    params: { overview: "full", geometries: "geojson" },
    headers: { "User-Agent": USER_AGENT },
    timeout: 15000,
  }))

  const ruta = respuesta.data?.routes?.[0]
  if (!ruta) return null

  return {
    distancia_metros: ruta.distance,
    duracion_segundos: ruta.duration,
    // OSRM devuelve [lon, lat]; Leaflet espera [lat, lon].
    coordenadas: ruta.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
  }
}

function vaciarCaches() {
  cacheDirecciones.vaciar()
  cacheInversa.vaciar()
}

module.exports = { leerCoordenadas, geocodificarDireccion, direccionDesdeCoordenadas, obtenerRuta, crearFila, vaciarCaches }
