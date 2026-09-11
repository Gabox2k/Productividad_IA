const axios = require("axios")

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
const USER_AGENT = "AnalizadorDeBaches/1.0 (uso local)"

// Nominatim (OpenStreetMap) es gratuito y no requiere API key, pero exige un
// User-Agent identificable y un máximo de 1 solicitud por segundo.
async function geocodificarDireccion(direccion) {
  const respuesta = await axios.get(NOMINATIM_URL, {
    // countrycodes acota los resultados a Paraguay: sin esto, direcciones
    // ambiguas o cortas ("España") pueden geocodificarse en otro país.
    params: { q: direccion, format: "json", limit: 1, countrycodes: "py" },
    headers: { "User-Agent": USER_AGENT },
    timeout: 15000,
  })

  const resultado = respuesta.data?.[0]
  if (!resultado) return null

  return { lat: parseFloat(resultado.lat), lon: parseFloat(resultado.lon) }
}

// Geocodificación inversa: convierte coordenadas GPS (del celular) en una
// dirección legible para pre-completar el formulario de reporte.
async function direccionDesdeCoordenadas(lat, lon) {
  const respuesta = await axios.get(NOMINATIM_REVERSE_URL, {
    params: { lat, lon, format: "json", zoom: 18 },
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "es" },
    timeout: 15000,
  })

  return respuesta.data?.display_name || null
}

// OSRM (Open Source Routing Machine), servidor demo público: gratuito y sin
// API key, igual que Nominatim. Perfil "driving" porque el personal de
// mantenimiento se traslada en vehículo entre baches.
async function obtenerRuta(origen, destino) {
  const coordenadas = `${origen.lon},${origen.lat};${destino.lon},${destino.lat}`
  const respuesta = await axios.get(`${OSRM_URL}/${coordenadas}`, {
    params: { overview: "full", geometries: "geojson" },
    headers: { "User-Agent": USER_AGENT },
    timeout: 15000,
  })

  const ruta = respuesta.data?.routes?.[0]
  if (!ruta) return null

  return {
    distancia_metros: ruta.distance,
    duracion_segundos: ruta.duration,
    // OSRM devuelve [lon, lat]; Leaflet espera [lat, lon].
    coordenadas: ruta.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
  }
}

module.exports = { geocodificarDireccion, direccionDesdeCoordenadas, obtenerRuta }
