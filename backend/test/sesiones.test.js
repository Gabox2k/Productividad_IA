const { test } = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const Database = require("better-sqlite3")
const bcrypt = require("bcryptjs")
const express = require("express")
const jwt = require("jsonwebtoken")

test("los cambios de rol revocan todas las sesiones de la cuenta", async (t) => {
  // Los módulos resuelven ../data/app.db desde su ubicación. Esta copia usa
  // una base y un proceso de promoción aislados incluso si hay un servidor activo.
  const backend = path.resolve(__dirname, "..")
  const copia = fs.mkdtempSync(path.join(backend, ".prueba-sesiones-"))
  let db
  let servidor
  const secretoAnterior = process.env.JWT_SECRET
  process.env.JWT_SECRET = "clave-local-de-la-prueba"
  t.after(async () => {
    if (servidor) await new Promise(resolve => servidor.close(resolve))
    if (db?.open) db.close()
    if (secretoAnterior === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = secretoAnterior
    assert.equal(path.dirname(fs.realpathSync(copia)), fs.realpathSync(backend))
    fs.rmSync(copia, { recursive: true, force: true })
  })
  for (const archivo of [
    "config/rutas.js", "db/database.js", "db/usuariosRepo.js", "middleware/auth.js", "middleware/seguridad.js",
    "routes/auth.js", "routes/usuarios.js", "scripts/crear-admin.js",
  ]) {
    const destino = path.join(copia, archivo)
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), destino)
  }
  fs.mkdirSync(path.join(copia, "data"))
  db = new Database(path.join(copia, "data", "app.db"))
  db.exec(`CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, email TEXT UNIQUE,
    password_hash TEXT, rol TEXT DEFAULT 'usuario' CHECK (rol IN ('usuario','admin')),
    creado_en TEXT DEFAULT (datetime('now'))
  )`)
  const hash = bcrypt.hashSync("prueba-123", 4)
  const insertar = db.prepare("INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)")
  insertar.run("Administración", "admin@example.test", hash, "admin")
  insertar.run("Ciudadano", "vecino@example.test", hash, "usuario")
  db.close()

  db = require(path.join(copia, "db/database.js"))
  const app = express()
  app.use(express.json())
  app.use("/api", require(path.join(copia, "routes/auth.js")), require(path.join(copia, "routes/usuarios.js")))
  await new Promise(resolve => { servidor = app.listen(0, "127.0.0.1", resolve) })
  const base = `http://127.0.0.1:${servidor.address().port}/api`

  function pedir(ruta, token, metodo = "GET", cuerpo) {
    const headers = { "Content-Type": "application/json" }
    if (token) headers.Authorization = `Bearer ${token}`
    return fetch(base + ruta, { method: metodo, headers, body: JSON.stringify(cuerpo) })
  }
  async function login(email) {
    const res = await pedir("/auth/login", null, "POST", { email, password: "prueba-123" })
    assert.equal(res.status, 200)
    return (await res.json()).token
  }
  const admin = await login("admin@example.test")
  const vecino = await login("vecino@example.test")
  const { id, email, rol } = jwt.verify(vecino, process.env.JWT_SECRET)
  const anterior = jwt.sign({ id, email, rol }, process.env.JWT_SECRET, { expiresIn: "7d" })
  const anteriorConOtroRol = jwt.sign({ id, email, rol: "admin" }, process.env.JWT_SECRET, { expiresIn: "7d" })
  async function cambiarRol(rolNuevo) {
    assert.equal((await pedir(`/usuarios/${id}/rol`, admin, "PATCH", { rol: rolNuevo })).status, 200)
  }
  async function estado(token, esperado, ruta = "/auth/me") {
    assert.equal((await pedir(ruta, token)).status, esperado)
  }

  await cambiarRol("usuario")
  await estado(anterior, 200)
  await estado(anteriorConOtroRol, 401, "/usuarios")
  await estado(vecino, 200)
  await cambiarRol("trabajador")
  await estado(vecino, 401)
  await estado(anterior, 401)
  const trabajador = await login(email)
  await estado(trabajador, 200)
  await cambiarRol("usuario")
  for (const obsoleto of [anterior, vecino, trabajador]) await estado(obsoleto, 401)

  const antesDePromover = await login(email)
  const promover = () => execFileSync(process.execPath, [path.join(copia, "scripts/crear-admin.js"), email])
  promover()
  await estado(antesDePromover, 401)
  const promovido = await login(email)
  await estado(promovido, 200, "/usuarios")
  promover()
  await estado(promovido, 200, "/usuarios")
  await cambiarRol("usuario")
  await estado(promovido, 401, "/usuarios")
  await estado(await login(email), 403, "/usuarios")
  await estado(admin, 200, "/usuarios")
})
