const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const bcrypt = require("bcryptjs")
const express = require("express")
const jwt = require("jsonwebtoken")

process.env.DATABASE_URL = "pglite:memoria"

test("cada persona puede borrar su cuenta y se lleva sus datos", async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-borrar-cuenta-"))
  const anteriores = { DATA_DIR: process.env.DATA_DIR, UPLOADS_DIR: process.env.UPLOADS_DIR, JWT_SECRET: process.env.JWT_SECRET }
  let db
  let servidor
  t.after(async () => {
    if (servidor) {
      servidor.closeAllConnections()
      await new Promise((resolve) => servidor.close(resolve))
    }
    await db?.cerrar()
    for (const [clave, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete process.env[clave]
      else process.env[clave] = valor
    }
    fs.rmSync(raiz, { recursive: true, force: true })
  })

  // Copia aislada del código: así esta prueba carga su propia base.
  const backend = path.resolve(__dirname, "..")
  const codigo = path.join(raiz, "codigo")
  for (const archivo of [
    "config/rutas.js", "db/database.js", "db/usuariosRepo.js",
    "middleware/auth.js", "middleware/seguridad.js", "routes/auth.js", "services/almacen.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(codigo, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(codigo, archivo))
  }
  fs.symlinkSync(path.join(backend, "node_modules"), path.join(codigo, "node_modules"), "junction")
  process.env.DATA_DIR = path.join(raiz, "datos")
  process.env.UPLOADS_DIR = path.join(raiz, "fotos")
  process.env.JWT_SECRET = "clave-local-de-la-prueba"
  fs.mkdirSync(process.env.UPLOADS_DIR)

  db = require(path.join(codigo, "db/database.js"))
  const hash = bcrypt.hashSync("clave-secreta", 4)
  const crearUsuario = (...datos) => db.uno("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, $4) RETURNING *", datos)
  const admin = await crearUsuario("Administración", "admin@example.test", hash, "admin")
  const vecina = await crearUsuario("Ana", "ana@example.test", hash, "usuario")
  const trabajador = await crearUsuario("Beto", "beto@example.test", hash, "trabajador")

  const crearReporte = async (...datos) => (await db.uno(`
    INSERT INTO reportes_baches (usuario_id, archivo_path, archivo_tipo, direccion, latitud, longitud, comentario_incidente, analisis_estado)
    VALUES ($1, $2, 'imagen', 'Calle 1', -25.3, -57.6, $3, $4) RETURNING id
  `, datos)).id
  const publicado = await crearReporte(vecina.id, "publicado.jpg", "Casi me caigo", "listo")
  const enCola = await crearReporte(vecina.id, "en-cola.jpg", null, "pendiente")
  const ajeno = await crearReporte(admin.id, "ajeno.jpg", null, "listo")
  for (const nombre of ["publicado.jpg", "en-cola.jpg", "ajeno.jpg"]) {
    fs.writeFileSync(path.join(process.env.UPLOADS_DIR, nombre), "foto")
  }
  await db.query("UPDATE reportes_baches SET estado = 'reparado', reparado_por = $1, reparacion_ronda = 1 WHERE id = $2", [trabajador.id, ajeno])
  await db.query("UPDATE reportes_baches SET en_progreso_por = $1, en_progreso_hasta = now() + interval '5 minutes' WHERE id = $2", [trabajador.id, publicado])
  await db.query("INSERT INTO votos_reparacion (reporte_id, ronda, usuario_id, voto) VALUES ($1, 1, $2, 'reparado')", [ajeno, vecina.id])
  const existe = async (id) => Boolean(await db.uno("SELECT 1 FROM usuarios WHERE id = $1", [id]))

  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(codigo, "routes/auth.js")))
  await new Promise((resolve) => { servidor = app.listen(0, "127.0.0.1", resolve) })
  const base = `http://127.0.0.1:${servidor.address().port}/api`
  const token = (u) => jwt.sign({ id: u.id, email: u.email, rol: u.rol, version_sesion: 0 }, process.env.JWT_SECRET)
  const borrar = (u, password) => fetch(`${base}/auth/cuenta`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token(u)}` },
    body: JSON.stringify({ password }),
  })

  // Sin la contraseña correcta no se borra nada (y la sesión sigue).
  assert.equal((await borrar(vecina, "otra-clave")).status, 403)
  assert.ok(await existe(vecina.id))

  assert.equal((await borrar(vecina, "clave-secreta")).status, 200)
  assert.equal(await existe(vecina.id), false)
  // El reporte que todavía no estaba en el mapa se borra con su foto.
  assert.equal(await db.uno("SELECT 1 FROM reportes_baches WHERE id = $1", [enCola]), undefined)
  assert.ok(!fs.existsSync(path.join(process.env.UPLOADS_DIR, "en-cola.jpg")))
  // El publicado sigue, sin datos de la vecina.
  const anonimo = await db.uno("SELECT r.comentario_incidente, u.nombre, u.email FROM reportes_baches r JOIN usuarios u ON u.id = r.usuario_id WHERE r.id = $1", [publicado])
  assert.deepEqual({ ...anonimo }, { comentario_incidente: null, nombre: "Cuenta eliminada", email: "cuentas-borradas@baches.local" })
  assert.ok(fs.existsSync(path.join(process.env.UPLOADS_DIR, "publicado.jpg")))
  assert.equal((await db.uno("SELECT COUNT(*)::int AS n FROM votos_reparacion")).n, 0)
  // Su sesión deja de valer.
  const me = await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${token(vecina)}` } })
  assert.equal(me.status, 401)

  // El trabajador: su reparación queda registrada de forma anónima y suelta el bache en progreso.
  assert.equal((await borrar(trabajador, "clave-secreta")).status, 200)
  const reparado = await db.uno("SELECT u.nombre FROM reportes_baches r JOIN usuarios u ON u.id = r.reparado_por WHERE r.id = $1", [ajeno])
  assert.equal(reparado.nombre, "Cuenta eliminada")
  assert.equal((await db.uno("SELECT en_progreso_por FROM reportes_baches WHERE id = $1", [publicado])).en_progreso_por, null)

  // El único administrador no puede dejar la app sin administración.
  assert.equal((await borrar(admin, "clave-secreta")).status, 409)
  assert.ok(await existe(admin.id))

  // Nadie puede entrar con la cuenta anónima.
  const login = await fetch(`${base}/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "cuentas-borradas@baches.local", password: "" }),
  })
  assert.notEqual(login.status, 200)
})
