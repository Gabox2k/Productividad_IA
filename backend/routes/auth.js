const express = require("express")
const fs = require("fs")
const path = require("path")
const bcrypt = require("bcryptjs")
const jwt = require("jsonwebtoken")

const usuariosRepo = require("../db/usuariosRepo")
const { UPLOADS_DIR } = require("../config/rutas")
const { requireAuth } = require("../middleware/auth")
const { limiteLogin, limiteRegistro } = require("../middleware/seguridad")

const router = express.Router()

function firmarToken(usuario) {
  return jwt.sign(
    { id: usuario.id, email: usuario.email, rol: usuario.rol, version_sesion: usuario.version_sesion },
    process.env.JWT_SECRET,
    { expiresIn: "7d", algorithm: "HS256" }
  )
}

const MAX_NOMBRE = 100
const MAX_EMAIL = 254
const MAX_PASSWORD = 72 // bcrypt ignora lo que pase de 72 bytes
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Dominios internos: los usa el sistema (p. ej. la cuenta de los reportes de
// GitHub Pages) y no se pueden registrar desde la web.
const DOMINIO_RESERVADO = /@[^@]*\.(local|localhost|internal)$/i

function textoDe(valor) {
  return typeof valor === "string" ? valor : ""
}

// Hash de relleno para que el login tarde lo mismo exista o no el email, y no
// se pueda averiguar qué cuentas están registradas midiendo el tiempo.
const HASH_FALSO = bcrypt.hashSync("contraseña-inexistente", 10)

router.post("/auth/registro", limiteRegistro, async (req, res) => {
  try {
    const nombre = textoDe(req.body?.nombre).trim()
    const email = textoDe(req.body?.email).trim().toLowerCase()
    const password = textoDe(req.body?.password)

    if (!nombre || !email || !password) {
      return res.status(400).json({ error: "Nombre, email y contraseña son obligatorios." })
    }
    if (nombre.length > MAX_NOMBRE) {
      return res.status(400).json({ error: `El nombre no puede superar los ${MAX_NOMBRE} caracteres.` })
    }
    if (email.length > MAX_EMAIL || !EMAIL_VALIDO.test(email) || DOMINIO_RESERVADO.test(email)) {
      return res.status(400).json({ error: "Ingresá un email válido." })
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "La contraseña debe tener al menos 8 caracteres." })
    }
    if (Buffer.byteLength(password) > MAX_PASSWORD) {
      return res.status(400).json({ error: `La contraseña no puede superar los ${MAX_PASSWORD} caracteres.` })
    }
    if (usuariosRepo.buscarPorEmail(email)) {
      return res.status(409).json({ error: "Ya existe una cuenta con ese email." })
    }

    const password_hash = await bcrypt.hash(password, 10)
    let usuario
    try {
      usuario = usuariosRepo.crear({ nombre, email, password_hash })
    } catch (err) {
      // Dos registros simultáneos con el mismo email: gana el primero.
      if (err.code === "SQLITE_CONSTRAINT_UNIQUE") {
        return res.status(409).json({ error: "Ya existe una cuenta con ese email." })
      }
      throw err
    }

    res.status(201).json({ id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol })
  } catch (err) {
    console.error("Error en /api/auth/registro:", err)
    res.status(500).json({ error: "Error al registrar el usuario." })
  }
})

router.post("/auth/login", limiteLogin, async (req, res) => {
  try {
    const email = textoDe(req.body?.email).trim().toLowerCase()
    const password = textoDe(req.body?.password)

    const credenciales = email ? usuariosRepo.buscarPorEmail(email) : undefined
    const passwordOk = await bcrypt.compare(password, credenciales?.password_hash ?? HASH_FALSO)
    if (!credenciales || !passwordOk) {
      return res.status(401).json({ error: "Credenciales inválidas." })
    }

    const usuario = usuariosRepo.buscarPorId(credenciales.id)
    if (!usuario) return res.status(401).json({ error: "Credenciales inválidas." })
    const token = firmarToken(usuario)
    res.json({
      token,
      usuario: { id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol },
    })
  } catch (err) {
    console.error("Error en /api/auth/login:", err)
    res.status(500).json({ error: "Error al iniciar sesión." })
  }
})

router.get("/auth/me", requireAuth, (req, res) => {
  res.json(req.usuario)
})

// Borra la cuenta propia. Pide la contraseña para que una sesión olvidada
// abierta no alcance para borrarla; comparte el límite de intentos del login.
router.delete("/auth/cuenta", limiteLogin, requireAuth, async (req, res) => {
  try {
    const password = textoDe(req.body?.password)
    const usuario = usuariosRepo.buscarPorId(req.usuario.id)
    const valida = await bcrypt.compare(password.slice(0, 200), usuario?.password_hash ?? HASH_FALSO)
    // 403 y no 401: una contraseña mal escrita no debe cerrar la sesión.
    if (!usuario || !password || !valida) {
      return res.status(403).json({ error: "La contraseña no es correcta." })
    }

    const resultado = usuariosRepo.borrarCuenta(usuario.id)
    if (resultado.error === "ultimo-admin") {
      return res.status(409).json({ error: "Sos el único administrador. Nombrá a otra persona como administradora antes de borrar tu cuenta." })
    }
    if (resultado.error) return res.status(404).json({ error: "La cuenta no existe." })

    for (const nombre of resultado.archivos) {
      try {
        fs.rmSync(path.join(UPLOADS_DIR, path.basename(nombre)), { force: true })
      } catch (err) {
        console.error(`No se pudo borrar ${nombre} de la cuenta borrada:`, err.message)
      }
    }
    res.json({ ok: true })
  } catch (err) {
    console.error("Error en /api/auth/cuenta:", err)
    res.status(500).json({ error: "No se pudo borrar la cuenta." })
  }
})

module.exports = router
