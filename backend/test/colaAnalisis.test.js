const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const bcrypt = require("bcryptjs")
const express = require("express")
const sharp = require("sharp")

process.env.DATABASE_URL = "pglite:memoria"

const ARCHIVOS = [
  "config/rutas.js", "db/database.js", "db/usuariosRepo.js", "db/reportesRepo.js", "middleware/auth.js",
  "middleware/seguridad.js", "routes/auth.js", "routes/baches.js", "services/bacheService.js",
  "services/archivosService.js", "services/criteriosBache.cjs", "services/geoService.js", "services/colaAnalisis.js",
  "services/almacen.js",
]
const ANALISIS = {
  nivel_peligro: 7, categoria: "ALTO", dimension_estimada: "Mediano", profundidad_estimada: "Moderada",
  ubicacion_en_via: "Centro", descripcion: "Bache.", riesgos: "Riesgo.", recomendacion: "Reparar.",
}

// Copia aislada del backend, con su base, sus fotos y sus subidas.
function preparar(t) {
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-cola-"))
  const anteriores = { UPLOADS_DIR: process.env.UPLOADS_DIR, TEMP_DIR: process.env.TEMP_DIR }
  process.env.UPLOADS_DIR = path.join(copia, "fotos")
  process.env.TEMP_DIR = path.join(copia, "subidas")
  fs.mkdirSync(process.env.UPLOADS_DIR)
  const limpiezas = []
  t.after(async () => {
    for (const limpiar of limpiezas.reverse()) await limpiar()
    for (const [clave, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete process.env[clave]
      else process.env[clave] = valor
    }
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of ARCHIVOS) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  const db = require(path.join(copia, "db/database.js"))
  limpiezas.push(() => db.cerrar())
  const repo = require(path.join(copia, "db/reportesRepo.js"))
  return { copia, db, repo, alFinal: (f) => limpiezas.push(f), uploads: process.env.UPLOADS_DIR }
}

test("la cola analiza de a uno, descarta lo que no es bache y reintenta los errores", async (t) => {
  const { copia, db, repo, uploads } = preparar(t)
  const { crearCola } = require(path.join(copia, "services/colaAnalisis.js"))
  const { crearAlmacenDisco } = require(path.join(copia, "services/almacen.js"))
  await db.query("INSERT INTO usuarios (nombre, email, password_hash) VALUES ('Ana', 'ana@example.test', 'x')")
  const crear = async (n) => {
    fs.writeFileSync(path.join(uploads, `${n}.jpg`), "foto")
    return (await repo.crear({
      usuario_id: 1, archivo_path: `${n}.jpg`, archivo_tipo: "imagen", direccion: `Calle ${n}`,
      latitud: -25, longitud: -57, analisis_estado: "pendiente",
    })).id
  }
  const bache = await crear(1)
  const noBache = await crear(2)
  const roto = await crear(3)
  const otro = await crear(4)
  assert.equal(await repo.posicionEnCola(otro), 4)
  assert.equal((await repo.listarPublicos()).length, 0, "lo que está en la cola no se publica")

  // La primera vez la IA no responde: no se pierde nada ni se gasta un intento.
  let iaCaida = true
  const llamadas = []
  async function analizar(archivo) {
    const nombre = path.basename(archivo)
    llamadas.push(nombre)
    if (iaCaida) throw Object.assign(new Error("connect ECONNREFUSED"), { isAxiosError: true, code: "ECONNREFUSED" })
    if (nombre === `${noBache}.jpg`) return null
    if (nombre === `${roto}.jpg`) throw new Error("No se pudo interpretar el análisis del bache.")
    return ANALISIS
  }
  const silencio = { log() {}, warn() {}, error() {} }
  const almacen = crearAlmacenDisco(uploads)
  const cola = crearCola({ analizar, repo, almacen, registrar: silencio, esperaSinIaMs: 50, revisionMs: 60000 })
  await cola.iniciar()
  assert.deepEqual(llamadas, [`${bache}.jpg`])
  assert.equal((await repo.buscarPorId(bache)).analisis_estado, "pendiente")
  assert.equal((await repo.buscarPorId(bache)).analisis_intentos, 0)

  // Durante la pausa no se insiste; después, se vacía la cola.
  iaCaida = false
  await cola.avisar()
  assert.equal(llamadas.length, 1)
  await new Promise((resolve) => setTimeout(resolve, 60))
  await cola.avisar()
  cola.detener()

  const r = (id) => repo.buscarPorId(id)
  assert.equal((await r(bache)).analisis_estado, "listo")
  assert.equal((await r(bache)).categoria, "ALTO")
  assert.equal((await r(noBache)).analisis_estado, "rechazado")
  assert.ok(!fs.existsSync(path.join(uploads, `${noBache}.jpg`)), "la foto que no es un bache se borra")
  assert.equal((await r(roto)).analisis_estado, "error")
  assert.equal((await r(roto)).analisis_intentos, 3)
  assert.equal((await r(otro)).analisis_estado, "listo")
  assert.equal(await repo.contarEnCola(), 0)
  assert.deepEqual((await repo.listarPublicos()).map((x) => x.id).sort(), [bache, otro])

  // Si el servidor se corta a mitad de un análisis, el reporte vuelve a la cola.
  const cortado = await crear(5)
  await repo.marcarAnalizando(cortado)
  assert.equal(await repo.reiniciarInterrumpidos(), 1)
  assert.equal((await r(cortado)).analisis_estado, "pendiente")
})

test("el reporte se recibe al instante y solo su autor y el personal siguen su análisis", async (t) => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "clave-local-de-la-prueba"
  const { copia, db, alFinal } = preparar(t)
  const hash = bcrypt.hashSync("prueba-123", 4)
  const insertar = (...datos) => db.query("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, $4)", datos)
  await insertar("Ana", "ana@example.test", hash, "usuario")
  await insertar("Beto", "beto@example.test", hash, "usuario")
  await insertar("T", "t@example.test", hash, "trabajador")

  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(copia, "routes/auth.js")), require(path.join(copia, "routes/baches.js")))
  const servidor = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)) })
  alFinal(() => new Promise((resolve) => { servidor.close(resolve); servidor.closeAllConnections() }))
  const base = `http://127.0.0.1:${servidor.address().port}/api`
  const token = async (email) => (await (await fetch(base + "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "prueba-123" }),
  })).json()).token
  const [ana, beto, trabajador] = await Promise.all(["ana", "beto", "t"].map((n) => token(`${n}@example.test`)))
  const pedir = (ruta, tok) => fetch(base + ruta, { headers: { Authorization: `Bearer ${tok}` } })

  const formulario = new FormData()
  formulario.append("direccion", "Calle Palma")
  formulario.append("latitud", "-25.28")
  formulario.append("longitud", "-57.63")
  const foto = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#555" } }).jpeg().toBuffer()
  formulario.append("archivo", new Blob([foto], { type: "image/jpeg" }), "bache.jpg")
  const res = await fetch(base + "/baches", { method: "POST", headers: { Authorization: `Bearer ${ana}` }, body: formulario })
  assert.equal(res.status, 202)
  const recibido = await res.json()
  assert.equal(recibido.analisis_estado, "pendiente")
  assert.equal(recibido.analisis_posicion, 1)
  assert.equal(recibido.nivel_peligro, null)

  assert.equal((await pedir(`/baches/${recibido.id}`, ana)).status, 200)
  assert.equal((await pedir(`/baches/${recibido.id}`, trabajador)).status, 200)
  assert.equal((await pedir(`/baches/${recibido.id}`, beto)).status, 404)
  assert.equal((await pedir("/baches/999", ana)).status, 404)
  // Un id que no es un número (o no entra en la base) no rompe la consulta.
  assert.equal((await pedir("/baches/abc", ana)).status, 404)
  assert.equal((await pedir("/baches/99999999999", ana)).status, 404)

  // Mientras espera a la IA, está en "mis reportes" pero no en los mapas.
  assert.equal((await (await pedir("/baches/mis-reportes", ana)).json()).length, 1)
  assert.equal((await (await pedir("/baches/publicos", beto)).json()).length, 0)
  assert.equal((await (await pedir("/baches/todos", trabajador)).json()).length, 0)
})
