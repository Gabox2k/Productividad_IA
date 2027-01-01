const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

process.env.DATABASE_URL = "pglite:memoria"

// Copia aislada del código: así cada base (en memoria) es independiente.
function copiaDelCodigo(raiz, nombre) {
  const backend = path.resolve(__dirname, "..")
  const codigo = path.join(raiz, nombre)
  for (const archivo of [
    "config/rutas.js", "db/database.js", "db/importar.js", "services/respaldo.js",
    "services/almacen.js", "middleware/seguridad.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(codigo, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(codigo, archivo))
  }
  fs.symlinkSync(path.join(backend, "node_modules"), path.join(codigo, "node_modules"), "junction")
  return (modulo) => require(path.join(codigo, modulo))
}

test("el respaldo copia la base y las fotos, y se puede restaurar en una base nueva", async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-respaldo-"))
  const bases = []
  t.after(async () => {
    for (const db of bases) await db.cerrar()
    fs.rmSync(raiz, { recursive: true, force: true })
  })

  const cargar = copiaDelCodigo(raiz, "codigo")
  const db = cargar("db/database.js")
  bases.push(db)
  const { respaldar } = cargar("services/respaldo.js")
  const { crearAlmacenDisco } = cargar("services/almacen.js")
  const fotos = path.join(raiz, "fotos")
  const almacen = crearAlmacenDisco(fotos)

  const { id: ana } = await db.uno("INSERT INTO usuarios (nombre, email, password_hash) VALUES ('Ana', 'ana@example.test', 'x') RETURNING id")
  const { id: reporte } = await db.uno(`
    INSERT INTO reportes_baches (usuario_id, archivo_path, archivo_tipo, direccion, latitud, longitud)
    VALUES ($1, 'a.jpg', 'imagen', 'Calle Palma', -25.28, -57.63) RETURNING id
  `, [ana])
  await almacen.guardar("a.jpg", Buffer.from("foto a"))

  const destino = path.join(raiz, "respaldos")
  const primero = await respaldar({ db, destino, almacen, conservar: 2 })
  assert.equal(primero.archivosNuevos, 1)
  const copia = JSON.parse(fs.readFileSync(primero.base, "utf8"))
  assert.equal(copia.tablas.usuarios[0].email, "ana@example.test")
  assert.equal(copia.tablas.reportes_baches[0].direccion, "Calle Palma")

  // Las fotos ya respaldadas no se vuelven a copiar; las nuevas sí.
  await almacen.guardar("b.jpg", Buffer.from("foto b"))
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.equal((await respaldar({ db, destino, almacen, conservar: 2 })).archivosNuevos, 1)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const ultimo = await respaldar({ db, destino, almacen, conservar: 2 })

  // Solo quedan las 2 copias más nuevas de la base (las .db viejas de SQLite no se tocan).
  fs.writeFileSync(path.join(destino, "base", "app-2026-01-01T00-00-00.db"), "sqlite")
  await new Promise((resolve) => setTimeout(resolve, 1100))
  await respaldar({ db, destino, almacen, conservar: 2 })
  const copias = fs.readdirSync(path.join(destino, "base"))
  assert.equal(copias.filter((n) => n.endsWith(".json")).length, 2, copias.join(", "))
  assert.ok(copias.includes("app-2026-01-01T00-00-00.db"))
  assert.ok(!copias.includes(path.basename(primero.base)))
  const archivos = () => fs.readdirSync(path.join(destino, "archivos")).filter((n) => !n.startsWith(".")).sort()
  assert.deepEqual(archivos(), ["a.jpg", "b.jpg"])

  // Se restaura en una base nueva, con sus fotos, y los id siguen después.
  const cargarOtra = copiaDelCodigo(raiz, "otra")
  const nueva = cargarOtra("db/database.js")
  bases.push(nueva)
  const { importarTablas, archivosUsados, copiarFotos } = cargarOtra("db/importar.js")
  const almacenNuevo = cargarOtra("services/almacen.js").crearAlmacenDisco(path.join(raiz, "fotos-nuevas"))
  const { tablas } = JSON.parse(fs.readFileSync(ultimo.base, "utf8"))
  assert.deepEqual(await importarTablas(nueva, tablas), { usuarios: 1, reportes_baches: 1, votos_reparacion: 0 })
  const subidas = await copiarFotos(almacenNuevo, path.join(destino, "archivos"), archivosUsados(tablas))
  assert.deepEqual(subidas, { subidos: 1, yaEstaban: 0, faltantes: [] })
  const restaurado = await nueva.uno("SELECT * FROM reportes_baches WHERE id = $1", [reporte])
  assert.equal(restaurado.direccion, "Calle Palma")
  assert.equal(restaurado.creado_en.toISOString(), copia.tablas.reportes_baches[0].creado_en)
  const { id: siguiente } = await nueva.uno("INSERT INTO usuarios (nombre, email, password_hash) VALUES ('Beto', 'beto@example.test', 'x') RETURNING id")
  assert.equal(siguiente, ana + 1)
  // Sobre una base con datos no se importa nada.
  await assert.rejects(importarTablas(nueva, tablas), /ya tiene datos/)

  // Una foto borrada del servidor sigue en el respaldo durante el plazo y
  // después se borra también de ahí.
  await almacen.borrar("a.jpg")
  const dia = 24 * 60 * 60 * 1000
  const hoy = Date.now()
  const opciones = { db, destino, almacen, conservar: 2, diasFotosBorradas: 3 }
  assert.equal((await respaldar({ ...opciones, ahora: hoy })).archivosBorrados, 0)
  assert.equal((await respaldar({ ...opciones, ahora: hoy + 2 * dia })).archivosBorrados, 0)
  assert.deepEqual(archivos(), ["a.jpg", "b.jpg"])
  assert.equal((await respaldar({ ...opciones, ahora: hoy + 3 * dia })).archivosBorrados, 1)
  assert.deepEqual(archivos(), ["b.jpg"])
})
