const crypto = require("crypto")
const bcrypt = require("bcryptjs")
const db = require("./database")

const ROLES_VALIDOS = ["usuario", "trabajador", "admin"]

function crear({ nombre, email, password_hash }) {
  const stmt = db.prepare(
    "INSERT INTO usuarios (nombre, email, password_hash) VALUES (?, ?, ?)"
  )
  const info = stmt.run(nombre, email.toLowerCase(), password_hash)
  return buscarPorId(info.lastInsertRowid)
}

function buscarPorEmail(email) {
  return db.prepare("SELECT * FROM usuarios WHERE email = ?").get(email.toLowerCase())
}

function buscarPorId(id) {
  return db.prepare("SELECT * FROM usuarios WHERE id = ?").get(id)
}

function promoverAdmin(email) {
  const info = db
    .prepare("UPDATE usuarios SET rol = 'admin' WHERE email = ?")
    .run(email.toLowerCase())
  return info.changes > 0
}

function listarTodos() {
  return db
    .prepare("SELECT id, nombre, email, rol, creado_en FROM usuarios ORDER BY creado_en DESC")
    .all()
}

function actualizarRol(id, rol) {
  if (!ROLES_VALIDOS.includes(rol)) return null
  const info = db.prepare("UPDATE usuarios SET rol = ? WHERE id = ?").run(rol, id)
  if (info.changes === 0) return null
  return buscarPorId(id)
}

// Cuenta interna a nombre de la cual quedan reportes sin un vecino detrás
// (los de GitHub Pages, los de cuentas borradas). Nadie puede entrar con ella:
// su contraseña es aleatoria y no se guarda en ningún lado, y su dominio no se
// puede registrar desde la web.
function cuentaDeSistema(email, nombre) {
  const existente = buscarPorEmail(email)
  if (existente) return existente
  return crear({ nombre, email, password_hash: bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10) })
}

const EMAIL_CUENTAS_BORRADAS = "cuentas-borradas@baches.local"

// Borra una cuenta y lo que es solo de esa persona:
// - Los reportes que no llegaron al mapa (en cola, rechazados, con error) se
//   borran con su foto.
// - Los publicados se conservan para que el bache se pueda reparar o quede
//   registro del trabajo, pero pasan a una cuenta anónima y pierden el comentario.
// - Si era personal, las reparaciones que hizo quedan a nombre de la cuenta
//   anónima y se sueltan los baches que tenía en progreso.
// - Sus votos se borran.
// Devuelve los archivos que hay que borrar del disco, o un código de error.
function borrarCuenta(id) {
  const anonima = cuentaDeSistema(EMAIL_CUENTAS_BORRADAS, "Cuenta eliminada")
  return db.transaction(() => {
    const usuario = buscarPorId(id)
    if (!usuario || usuario.id === anonima.id) return { error: "no-encontrado" }
    if (usuario.rol === "admin") {
      const { admins } = db.prepare("SELECT COUNT(*) AS admins FROM usuarios WHERE rol = 'admin'").get()
      if (admins <= 1) return { error: "ultimo-admin" }
    }

    const borrables = db.prepare(`
      SELECT id, archivo_path, reparacion_foto_path FROM reportes_baches
      WHERE usuario_id = ? AND analisis_estado <> 'listo'
    `).all(id)
    const archivos = borrables.flatMap((r) => [r.archivo_path, r.reparacion_foto_path]).filter(Boolean)
    db.prepare("DELETE FROM reportes_baches WHERE usuario_id = ? AND analisis_estado <> 'listo'").run(id)
    db.prepare("UPDATE reportes_baches SET usuario_id = ?, comentario_incidente = NULL WHERE usuario_id = ?").run(anonima.id, id)
    db.prepare("UPDATE reportes_baches SET reparado_por = ? WHERE reparado_por = ?").run(anonima.id, id)
    db.prepare("UPDATE reportes_baches SET en_progreso_por = NULL, en_progreso_hasta = NULL WHERE en_progreso_por = ?").run(id)
    db.prepare("DELETE FROM votos_reparacion WHERE usuario_id = ?").run(id)
    db.prepare("DELETE FROM usuarios WHERE id = ?").run(id)
    return { archivos, reportesBorrados: borrables.length }
  })()
}

module.exports = {
  crear, buscarPorEmail, buscarPorId, promoverAdmin, listarTodos, actualizarRol, cuentaDeSistema, borrarCuenta,
  ROLES_VALIDOS, EMAIL_CUENTAS_BORRADAS,
}
