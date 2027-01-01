const crypto = require("crypto")
const bcrypt = require("bcryptjs")
const db = require("./database")

const ROLES_VALIDOS = ["usuario", "trabajador", "admin"]

function crear({ nombre, email, password_hash }) {
  return db.uno(
    "INSERT INTO usuarios (nombre, email, password_hash) VALUES ($1, $2, $3) RETURNING *",
    [nombre, email.toLowerCase(), password_hash]
  )
}

function buscarPorEmail(email) {
  return db.uno("SELECT * FROM usuarios WHERE email = $1", [email.toLowerCase()])
}

function buscarPorId(id) {
  return db.uno("SELECT * FROM usuarios WHERE id = $1", [id])
}

async function promoverAdmin(email) {
  const { rowCount } = await db.query("UPDATE usuarios SET rol = 'admin' WHERE email = $1", [email.toLowerCase()])
  return rowCount > 0
}

function listarTodos() {
  return db.todos("SELECT id, nombre, email, rol, creado_en FROM usuarios ORDER BY creado_en DESC, id DESC")
}

async function actualizarRol(id, rol) {
  if (!ROLES_VALIDOS.includes(rol)) return null
  return (await db.uno("UPDATE usuarios SET rol = $1 WHERE id = $2 RETURNING *", [rol, id])) ?? null
}

// Cuenta interna a nombre de la cual quedan reportes sin un vecino detrás
// (los de GitHub Pages, los de cuentas borradas). Nadie puede entrar con ella:
// su contraseña es aleatoria y no se guarda en ningún lado, y su dominio no se
// puede registrar desde la web.
async function cuentaDeSistema(email, nombre) {
  const existente = await buscarPorEmail(email)
  if (existente) return existente
  const hash = bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10)
  // Si otro pedido la creó recién, se usa esa.
  await db.query(
    "INSERT INTO usuarios (nombre, email, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING",
    [nombre, email.toLowerCase(), hash]
  )
  return buscarPorEmail(email)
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
// Devuelve los archivos que hay que borrar del almacén, o un código de error.
async function borrarCuenta(id) {
  const anonima = await cuentaDeSistema(EMAIL_CUENTAS_BORRADAS, "Cuenta eliminada")
  return db.transaccion(async (tx) => {
    const usuario = await tx.uno("SELECT * FROM usuarios WHERE id = $1 FOR UPDATE", [id])
    if (!usuario || usuario.id === anonima.id) return { error: "no-encontrado" }
    if (usuario.rol === "admin") {
      // Se bloquean las filas de los admins: si dos se borran a la vez, el
      // segundo espera y ve que ya es el último.
      const admins = await tx.todos("SELECT id FROM usuarios WHERE rol = 'admin' FOR UPDATE")
      if (admins.length <= 1) return { error: "ultimo-admin" }
    }

    const borrables = await tx.todos(`
      DELETE FROM reportes_baches WHERE usuario_id = $1 AND analisis_estado <> 'listo'
      RETURNING archivo_path, reparacion_foto_path
    `, [id])
    const archivos = borrables.flatMap((r) => [r.archivo_path, r.reparacion_foto_path]).filter(Boolean)
    await tx.query("UPDATE reportes_baches SET usuario_id = $1, comentario_incidente = NULL WHERE usuario_id = $2", [anonima.id, id])
    await tx.query("UPDATE reportes_baches SET reparado_por = $1 WHERE reparado_por = $2", [anonima.id, id])
    await tx.query("UPDATE reportes_baches SET en_progreso_por = NULL, en_progreso_hasta = NULL WHERE en_progreso_por = $1", [id])
    await tx.query("DELETE FROM votos_reparacion WHERE usuario_id = $1", [id])
    await tx.query("DELETE FROM usuarios WHERE id = $1", [id])
    return { archivos, reportesBorrados: borrables.length }
  })
}

module.exports = {
  crear, buscarPorEmail, buscarPorId, promoverAdmin, listarTodos, actualizarRol, cuentaDeSistema, borrarCuenta,
  ROLES_VALIDOS, EMAIL_CUENTAS_BORRADAS,
}
