const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

test("importa una sola vez los reportes del buzón de GitHub Pages y los borra de allá", async (t) => {
  // Copia aislada: los módulos resuelven ../data y ../uploads_baches desde su ubicación.
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-pages-"))
  let db
  t.after(() => {
    if (db?.open) db.close()
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of ["db/database.js", "db/reportesRepo.js", "db/usuariosRepo.js", "services/sincronizacionPages.js"]) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  db = require(path.join(copia, "db/database.js"))
  const { crearSincronizador } = require(path.join(copia, "services/sincronizacionPages.js"))

  const id = "0f8e4b1c-2a3d-4e5f-8a9b-0c1d2e3f4a5b"
  const analisis = {
    nivel_peligro: 8, categoria: "CRÍTICO", dimension_estimada: "Mediano", profundidad_estimada: "Moderada",
    ubicacion_en_via: "Centro del carril", descripcion: "Bache mediano.", riesgos: "Riesgo crítico.", recomendacion: "Reparar ya.",
  }
  const buzon = new Map([
    [id, { id, direccion: "Calle Palma", latitud: -25.28, longitud: -57.63, comentario: "Rompió una llanta", analisis }],
    ["sin-uuid", { id: "sin-uuid", direccion: "X", latitud: 0, longitud: 0, analisis }],
  ])
  const foto = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
  const pedidos = []
  async function fetch(url, opciones) {
    assert.equal(opciones.headers.Authorization, "Bearer clave")
    const ruta = new URL(url).pathname
    pedidos.push(`${opciones.method ?? "GET"} ${ruta}`)
    if (ruta === "/sincronizar") return Response.json({ reportes: [...buzon.values()] })
    const [, , rid, extra] = ruta.split("/")
    if (extra === "foto") return new Response(foto, { headers: { "Content-Type": "image/jpeg" } })
    buzon.delete(decodeURIComponent(rid))
    return new Response(null, { status: 204 })
  }
  const silencio = { log() {}, warn() {} }
  const { sincronizar } = crearSincronizador({ url: "https://buzon.example/", token: "clave", fetch, registrar: silencio })

  assert.equal(await sincronizar(), 1)
  assert.equal(buzon.size, 0)
  const filas = db.prepare("SELECT r.*, u.nombre FROM reportes_baches r JOIN usuarios u ON u.id = r.usuario_id").all()
  assert.equal(filas.length, 1)
  assert.equal(filas[0].origen_pages_id, id)
  assert.equal(filas[0].nombre, "Vecinos (GitHub Pages)")
  assert.equal(filas[0].estado, "pendiente")
  assert.equal(filas[0].nivel_peligro, 8)
  assert.equal(filas[0].comentario_incidente, "Rompió una llanta")
  assert.deepEqual(fs.readFileSync(path.join(copia, "uploads_baches", filas[0].archivo_path)), foto)

  // Si el borrado remoto falló antes, el mismo reporte vuelve: no se duplica.
  buzon.set(id, { id, direccion: "Calle Palma", latitud: -25.28, longitud: -57.63, analisis })
  assert.equal(await sincronizar(), 0)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reportes_baches").get().n, 1)
  assert.equal(buzon.size, 0)
  assert.ok(!pedidos.includes(`GET /sincronizar/sin-uuid/foto`))
})

test("un reporte con problemas no traba la importación de los demás", async (t) => {
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-pages-cola-"))
  let db
  t.after(() => {
    if (db?.open) db.close()
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of ["db/database.js", "db/reportesRepo.js", "db/usuariosRepo.js", "services/sincronizacionPages.js"]) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  db = require(path.join(copia, "db/database.js"))
  const { crearSincronizador } = require(path.join(copia, "services/sincronizacionPages.js"))

  const analisis = {
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: "Chico", profundidad_estimada: "Leve",
    ubicacion_en_via: "Borde", descripcion: "Bache.", riesgos: "Riesgo.", recomendacion: "Reparar.",
  }
  const reporte = (id) => ({ id, direccion: "Calle", latitud: -25.28, longitud: -57.63, analisis })
  const noJpeg = "11111111-1111-4111-8111-111111111111"
  const caido = "22222222-2222-4222-8222-222222222222"
  const bueno = "33333333-3333-4333-8333-333333333333"
  const buzon = new Map([noJpeg, caido, bueno].map((id) => [id, reporte(id)]))
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])

  async function fetch(url, opciones) {
    const ruta = new URL(url).pathname
    if (ruta === "/sincronizar") return Response.json({ reportes: [...buzon.values()] })
    const [, , rid, extra] = ruta.split("/")
    if (extra === "foto") {
      if (rid === caido) return new Response("error", { status: 500 })
      return new Response(rid === noJpeg ? Buffer.from("<html>") : jpeg)
    }
    buzon.delete(decodeURIComponent(rid))
    return new Response(null, { status: 204 })
  }
  const { sincronizar } = crearSincronizador({ url: "https://buzon.example", token: "clave", fetch, registrar: { log() {}, warn() {} } })

  assert.equal(await sincronizar(), 1)
  // La foto inválida se descarta; el que falló por la red queda para reintentar.
  assert.deepEqual([...buzon.keys()], [caido])
  assert.deepEqual(db.prepare("SELECT origen_pages_id FROM reportes_baches").all(), [{ origen_pages_id: bueno }])
})
