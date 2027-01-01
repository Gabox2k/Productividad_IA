const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const bcrypt = require("bcryptjs")
const express = require("express")
const sharp = require("sharp")

process.env.DATABASE_URL = "pglite:memoria"

// Limpieza en orden inverso (servidor, base y recién después la carpeta):
// Windows no deja borrar la carpeta con la base todavía abierta.
function limpiezas(t) {
  const pendientes = []
  t.after(async () => {
    for (const limpiar of pendientes.reverse()) await limpiar()
  })
  return (limpiar) => pendientes.push(limpiar)
}

// Copia aislada del backend con su propia base: los módulos resuelven
// ../data y ../uploads_baches desde su ubicación.
function copiaAislada(alFinal, prefijo, archivos) {
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, prefijo))
  alFinal(() => fs.rmSync(copia, { recursive: true, force: true }))
  for (const archivo of archivos) {
    fs.mkdirSync(path.dirname(path.join(copia, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(copia, archivo))
  }
  return copia
}

async function levantar(alFinal, app) {
  const servidor = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s))
  })
  alFinal(() => new Promise((resolve) => {
    servidor.close(resolve)
    servidor.closeAllConnections()
  }))
  return `http://127.0.0.1:${servidor.address().port}/api`
}

test("el registro valida los datos y el login frena la fuerza bruta", async (t) => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "clave-local-de-la-prueba"
  const alFinal = limpiezas(t)
  const copia = copiaAislada(alFinal, ".prueba-seguridad-auth-", [
    "config/rutas.js", "db/database.js", "db/usuariosRepo.js", "middleware/auth.js", "middleware/seguridad.js", "routes/auth.js",
    "services/almacen.js",
  ])
  const db = require(path.join(copia, "db/database.js"))
  alFinal(() => db.cerrar())
  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(copia, "routes/auth.js")))
  const base = await levantar(alFinal, app)
  const enviar = (ruta, cuerpo) =>
    fetch(base + ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) })

  // La cuenta interna de los reportes de GitHub Pages no se puede reservar.
  assert.equal((await enviar("/auth/registro", { nombre: "X", email: "vecinos-pages@baches.local", password: "12345678" })).status, 400)
  assert.equal((await enviar("/auth/registro", { nombre: "X", email: "no-es-un-email", password: "12345678" })).status, 400)
  assert.equal((await enviar("/auth/registro", { nombre: "X", email: "corta@example.test", password: "1234567" })).status, 400)
  assert.equal((await enviar("/auth/registro", { nombre: ["X"], email: "tipo@example.test", password: "12345678" })).status, 400)
  assert.equal((await enviar("/auth/registro", { nombre: "Ana", email: "ana@example.test", password: "12345678" })).status, 201)
  assert.equal((await enviar("/auth/registro", { nombre: "Ana", email: "ANA@example.test", password: "12345678" })).status, 409)

  assert.equal((await enviar("/auth/login", { email: "ana@example.test", password: "12345678" })).status, 200)
  const estados = []
  for (let i = 0; i < 10; i++) estados.push((await enviar("/auth/login", { email: "ana@example.test", password: "mala" })).status)
  assert.ok(estados.includes(401))
  assert.equal(estados.at(-1), 429)
})

test("la foto de una reparación solo se acepta si es una imagen segura", async (t) => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "clave-local-de-la-prueba"
  const alFinal = limpiezas(t)
  // Las subidas en curso de esta prueba no se mezclan con las del servidor real.
  const temporalAnterior = process.env.TEMP_DIR
  alFinal(() => {
    if (temporalAnterior === undefined) delete process.env.TEMP_DIR
    else process.env.TEMP_DIR = temporalAnterior
  })
  const copia = copiaAislada(alFinal, ".prueba-seguridad-fotos-", [
    "config/rutas.js", "db/database.js", "db/usuariosRepo.js", "db/reportesRepo.js", "middleware/auth.js", "middleware/seguridad.js",
    "routes/auth.js", "routes/baches.js", "services/bacheService.js", "services/archivosService.js", "services/criteriosBache.cjs", "services/geoService.js", "services/colaAnalisis.js",
    "services/almacen.js",
  ])
  process.env.TEMP_DIR = path.join(copia, "subidas")
  const db = require(path.join(copia, "db/database.js"))
  alFinal(() => db.cerrar())
  const hash = bcrypt.hashSync("prueba-123", 4)
  await db.query("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ('T', 't@example.test', $1, 'trabajador')", [hash])
  const reporte = await require(path.join(copia, "db/reportesRepo.js")).crear({
    usuario_id: 1, archivo_path: "x.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: -25, longitud: -57,
    nivel_peligro: 5, categoria: "MEDIO", dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
  })

  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(copia, "routes/auth.js")), require(path.join(copia, "routes/baches.js")))
  const base = await levantar(alFinal, app)
  const login = await fetch(base + "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "t@example.test", password: "prueba-123" }),
  })
  const { token } = await login.json()

  const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#555" } }).jpeg().toBuffer()
  async function reparar(nombre, tipo, contenido = Buffer.from("<svg onload=alert(1)>")) {
    const formulario = new FormData()
    formulario.append("materiales", "Asfalto en frío y compactadora")
    formulario.append("foto", new Blob([contenido], { type: tipo }), nombre)
    return fetch(`${base}/baches/${reporte.id}/reparado`, {
      method: "PATCH", headers: { Authorization: `Bearer ${token}` }, body: formulario,
    })
  }

  // Antes se aceptaba cualquier extensión si el tipo MIME decía "image/...".
  assert.equal((await reparar("ataque.html", "image/png")).status, 400)
  assert.equal((await reparar("ataque.svg", "image/svg+xml")).status, 400)
  assert.equal((await reparar("blob", "image/svg+xml")).status, 400)

  // Un archivo con nombre de foto pero contenido que no es imagen tampoco.
  assert.equal((await reparar("foto.jpg", "image/jpeg")).status, 400)

  const ok = await reparar("blob", "image/jpeg", jpeg)
  assert.equal(ok.status, 200)
  const { reparacion_foto_url } = await ok.json()
  assert.match(reparacion_foto_url, /^\/archivos-baches\/[0-9a-f-]{36}\.jpg$/)
})
