const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const bcrypt = require("bcryptjs")
const express = require("express")

process.env.DATABASE_URL = "pglite:memoria"

test("los listados responden 304 mientras no cambie nada", async (t) => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "clave-local-de-la-prueba"
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-listados-"))
  const anterior = process.env.TEMP_DIR
  process.env.TEMP_DIR = path.join(copia, "subidas")
  let db, servidor
  t.after(async () => {
    if (servidor) await new Promise((resolve) => { servidor.close(resolve); servidor.closeAllConnections() })
    await db?.cerrar()
    if (anterior === undefined) delete process.env.TEMP_DIR
    else process.env.TEMP_DIR = anterior
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of [
    "config/rutas.js", "db/database.js", "db/usuariosRepo.js", "db/reportesRepo.js", "middleware/auth.js",
    "middleware/seguridad.js", "routes/auth.js", "routes/baches.js", "services/bacheService.js",
    "services/archivosService.js", "services/criteriosBache.cjs", "services/geoService.js", "services/colaAnalisis.js",
    "services/almacen.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  db = require(path.join(copia, "db/database.js"))
  const hash = bcrypt.hashSync("prueba-123", 4)
  const insertar = async (...datos) =>
    (await db.uno("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, $4) RETURNING id", datos)).id
  const trabajador = await insertar("T", "t@example.test", hash, "trabajador")
  await insertar("Ana", "ana@example.test", hash, "usuario")
  await insertar("Beto", "beto@example.test", hash, "usuario")
  const repo = require(path.join(copia, "db/reportesRepo.js"))
  const { id } = await repo.crear({
    usuario_id: 2, archivo_path: "x.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: -25, longitud: -57,
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
  })

  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(copia, "routes/auth.js")), require(path.join(copia, "routes/baches.js")))
  await new Promise((resolve) => { servidor = app.listen(0, "127.0.0.1", resolve) })
  const base = `http://127.0.0.1:${servidor.address().port}/api`
  async function token(email) {
    const res = await fetch(base + "/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "prueba-123" }),
    })
    return (await res.json()).token
  }
  const ana = await token("ana@example.test")
  const beto = await token("beto@example.test")
  const listar = (tok, etiqueta) => fetch(base + "/baches/publicos", {
    headers: { Authorization: `Bearer ${tok}`, ...(etiqueta ? { "If-None-Match": etiqueta } : {}) },
  })

  const primera = await listar(ana)
  assert.equal(primera.status, 200)
  const etiqueta = primera.headers.get("etag")
  assert.match(etiqueta, /^W\//)
  assert.equal((await listar(ana, etiqueta)).status, 304)

  // La etiqueta es por cuenta: cada una ve su propio voto.
  assert.equal((await listar(beto, etiqueta)).status, 200)

  // Cualquier cambio en los datos invalida la etiqueta.
  await repo.marcarReparado(id, { usuario_id: trabajador })
  const despues = await listar(ana, etiqueta)
  assert.equal(despues.status, 200)
  assert.equal((await despues.json())[0].estado, "reparado")
  const nueva = despues.headers.get("etag")
  assert.notEqual(nueva, etiqueta)
  await repo.votar(id, 3, "reparado")
  const trasVotar = await listar(ana, nueva)
  assert.equal(trasVotar.status, 200)

  // Un cambio hecho desde otro proceso (un script) también cuenta: la
  // versión vive en la base, no en el servidor.
  const otra = trasVotar.headers.get("etag")
  await db.query("UPDATE usuarios SET nombre = 'Ana María' WHERE email = 'ana@example.test'")
  assert.equal((await listar(ana, otra)).status, 200)
})
