const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const Database = require("better-sqlite3")

test("los datos van a las carpetas configuradas y el respaldo copia la base y las fotos", async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-respaldo-"))
  const anteriores = { DATA_DIR: process.env.DATA_DIR, UPLOADS_DIR: process.env.UPLOADS_DIR }
  let db
  t.after(() => {
    if (db?.open) db.close()
    for (const [clave, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete process.env[clave]
      else process.env[clave] = valor
    }
    fs.rmSync(raiz, { recursive: true, force: true })
  })
  // Copia aislada del código: así esta prueba carga su propia base.
  const backend = path.resolve(__dirname, "..")
  const codigo = path.join(raiz, "codigo")
  for (const archivo of ["config/rutas.js", "db/database.js", "services/respaldo.js"]) {
    fs.mkdirSync(path.dirname(path.join(codigo, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(codigo, archivo))
  }
  fs.symlinkSync(path.join(backend, "node_modules"), path.join(codigo, "node_modules"), "junction")

  process.env.DATA_DIR = path.join(raiz, "datos")
  process.env.UPLOADS_DIR = path.join(raiz, "fotos")
  db = require(path.join(codigo, "db/database.js"))
  assert.ok(fs.existsSync(path.join(raiz, "datos", "app.db")), "la base se crea en DATA_DIR")
  assert.ok(!fs.existsSync(path.join(codigo, "data")), "y no dentro del código")

  db.prepare("INSERT INTO usuarios (nombre, email, password_hash) VALUES ('Ana', 'ana@example.test', 'x')").run()
  fs.mkdirSync(process.env.UPLOADS_DIR)
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, "a.jpg"), "foto a")

  const { respaldar } = require(path.join(codigo, "services/respaldo.js"))
  const destino = path.join(raiz, "respaldos")
  const primero = await respaldar({ db, destino, uploads: process.env.UPLOADS_DIR, conservar: 2 })
  assert.equal(primero.archivosNuevos, 1)
  const copia = new Database(primero.base, { readonly: true })
  assert.equal(copia.prepare("SELECT email FROM usuarios").get().email, "ana@example.test")
  copia.close()

  // Las fotos ya respaldadas no se vuelven a copiar; las nuevas sí.
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, "b.jpg"), "foto b")
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.equal((await respaldar({ db, destino, uploads: process.env.UPLOADS_DIR, conservar: 2 })).archivosNuevos, 1)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  await respaldar({ db, destino, uploads: process.env.UPLOADS_DIR, conservar: 2 })

  // Solo quedan las 2 copias más nuevas de la base.
  const bases = fs.readdirSync(path.join(destino, "base"))
  assert.equal(bases.length, 2, bases.join(", "))
  assert.ok(!bases.includes(path.basename(primero.base)))
  const archivos = () => fs.readdirSync(path.join(destino, "archivos")).filter((n) => !n.startsWith(".")).sort()
  assert.deepEqual(archivos(), ["a.jpg", "b.jpg"])

  // Una foto borrada del servidor sigue en el respaldo durante el plazo y
  // después se borra también de ahí.
  fs.rmSync(path.join(process.env.UPLOADS_DIR, "a.jpg"))
  const dia = 24 * 60 * 60 * 1000
  const hoy = Date.now()
  const opciones = { db, destino, uploads: process.env.UPLOADS_DIR, conservar: 2, diasFotosBorradas: 3 }
  assert.equal((await respaldar({ ...opciones, ahora: hoy })).archivosBorrados, 0)
  assert.equal((await respaldar({ ...opciones, ahora: hoy + 2 * dia })).archivosBorrados, 0)
  assert.deepEqual(archivos(), ["a.jpg", "b.jpg"])
  assert.equal((await respaldar({ ...opciones, ahora: hoy + 3 * dia })).archivosBorrados, 1)
  assert.deepEqual(archivos(), ["b.jpg"])
})
