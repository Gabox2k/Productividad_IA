const { test } = require("node:test")
const assert = require("node:assert/strict")
const axios = require("axios")

process.env.GEO_INTERVALO_MS = "300"
const geo = require("../services/geoService")

test("Nominatim se consulta una vez por dirección y nunca más de una vez por intervalo", async (t) => {
  const original = axios.get
  t.after(() => { axios.get = original })
  const pedidos = []
  axios.get = async (url, opciones) => {
    pedidos.push({ url, params: opciones.params, hora: Date.now() })
    if (url.endsWith("/reverse")) return { data: { display_name: "Calle Palma, Asunción" } }
    if (opciones.params.q === "calle inexistente") return { data: [] }
    return { data: [{ lat: "-25.28", lon: "-57.63" }] }
  }
  geo.vaciarCaches()

  const [a, b] = await Promise.all([geo.geocodificarDireccion("Calle Palma"), geo.geocodificarDireccion("Calle Perú")])
  assert.deepEqual(a, { lat: -25.28, lon: -57.63 })
  assert.deepEqual(b, { lat: -25.28, lon: -57.63 })
  assert.equal(pedidos.length, 2)
  assert.ok(pedidos[1].hora - pedidos[0].hora >= 290, "la segunda consulta esperó su turno")

  // Misma dirección con otra escritura: sale de la caché.
  assert.deepEqual(await geo.geocodificarDireccion("  calle   PALMA "), a)
  assert.equal(await geo.geocodificarDireccion("calle inexistente"), null)
  assert.equal(await geo.geocodificarDireccion("Calle inexistente"), null)
  assert.equal(pedidos.length, 3)

  // Posiciones GPS a pocos metros comparten la dirección.
  assert.equal(await geo.direccionDesdeCoordenadas(-25.280001, -57.630001), "Calle Palma, Asunción")
  assert.equal(await geo.direccionDesdeCoordenadas(-25.280004, -57.630004), "Calle Palma, Asunción")
  assert.equal(pedidos.length, 4)

  // Un error no se guarda: la próxima vez se vuelve a consultar.
  axios.get = async () => { throw new Error("sin conexión") }
  await assert.rejects(geo.geocodificarDireccion("Calle Brasil"), /sin conexión/)
  axios.get = async () => ({ data: [{ lat: "-25.3", lon: "-57.6" }] })
  assert.deepEqual(await geo.geocodificarDireccion("Calle Brasil"), { lat: -25.3, lon: -57.6 })
})

test("la fila rechaza pedidos cuando ya hay demasiados esperando", async () => {
  const enFila = geo.crearFila(50)
  const pedidos = Array.from({ length: 31 }, (_, i) => enFila(async () => i))
  await assert.rejects(pedidos[30], /saturado/)
  assert.deepEqual(await Promise.all(pedidos.slice(0, 30)), Array.from({ length: 30 }, (_, i) => i))
})
