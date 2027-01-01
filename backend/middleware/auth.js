const jwt = require("jsonwebtoken")
const usuariosRepo = require("../db/usuariosRepo")

// Los id de la base son INTEGER de PostgreSQL: uno más grande haría fallar la consulta.
const ID_MAXIMO = 2147483647

// Devuelve el id numérico válido, o null.
function leerId(valor) {
  const id = typeof valor === "string" && /^\d{1,10}$/.test(valor) ? Number(valor) : valor
  return Number.isSafeInteger(id) && id > 0 && id <= ID_MAXIMO ? id : null
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || ""
  const token = header.startsWith("Bearer ") ? header.slice(7) : null

  if (!token) {
    return res.status(401).json({ error: "No autenticado." })
  }

  let payload
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] })
  } catch {
    return res.status(401).json({ error: "Sesión inválida o expirada." })
  }

  const id = Number.isSafeInteger(payload?.id) ? leerId(payload.id) : null
  const usuario = id && await usuariosRepo.buscarPorId(id)
  if (!usuario) return res.status(401).json({ error: "Sesión inválida." })

  // Los tokens anteriores a la migración pertenecen a la versión inicial.
  const version = payload.version_sesion === undefined ? 0 : payload.version_sesion
  if (version !== usuario.version_sesion || payload.rol !== usuario.rol) {
    return res.status(401).json({ error: "Tu rol cambió. Volvé a iniciar sesión." })
  }
  req.usuario = { id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol }
  next()
}

// Middleware genérico: solo deja pasar a los roles indicados.
function requireRole(...rolesPermitidos) {
  return (req, res, next) =>
    requireAuth(req, res, () => {
      if (!rolesPermitidos.includes(req.usuario.rol)) {
        return res.status(403).json({ error: "No tenés permisos para realizar esta acción." })
      }
      next()
    })
}

const requireAdmin = requireRole("admin")
// El personal de mantenimiento (trabajador) también gestiona el estado de
// los reportes, igual que el admin.
const requireStaff = requireRole("admin", "trabajador")

module.exports = { requireAuth, requireRole, requireAdmin, requireStaff, leerId }
