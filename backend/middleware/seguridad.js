const { rateLimit } = require("express-rate-limit")

// Cabeceras básicas de seguridad para todas las respuestas.
function cabecerasSeguridad(req, res, next) {
  // Impide que el navegador "adivine" el tipo de un archivo subido y lo
  // ejecute como HTML o script.
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "SAMEORIGIN")
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
  next()
}

// Los archivos que suben los usuarios se sirven aislados: aunque alguien
// lograra subir un HTML o un SVG con scripts, el navegador no los ejecuta.
function cabecerasArchivosSubidos(res) {
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox")
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
}

function limitador({ ventanaMs, maximo, mensaje, porUsuario = false }) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: maximo,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Para rutas autenticadas se limita por cuenta (así varios vecinos detrás
    // de la misma IP, por ejemplo una red móvil, no se bloquean entre sí).
    ...(porUsuario ? { keyGenerator: (req) => `usuario:${req.usuario.id}` } : {}),
    handler: (req, res) => res.status(429).json({ error: mensaje }),
  })
}

// Frena los intentos de adivinar contraseñas.
const limiteLogin = limitador({
  ventanaMs: 15 * 60 * 1000,
  maximo: 10,
  mensaje: "Demasiados intentos de inicio de sesión. Esperá 15 minutos e intentá de nuevo.",
})

const limiteRegistro = limitador({
  ventanaMs: 60 * 60 * 1000,
  maximo: 10,
  mensaje: "Demasiados registros desde esta conexión. Intentá de nuevo más tarde.",
})

// Cada reporte dispara un análisis de IA (costoso): se limita por cuenta.
const limiteReportes = limitador({
  ventanaMs: 60 * 60 * 1000,
  maximo: 20,
  porUsuario: true,
  mensaje: "Llegaste al máximo de reportes por hora. Intentá de nuevo más tarde.",
})

// Geocodificación y rutas usan servicios públicos gratuitos (Nominatim y
// OSRM) que bloquean a quien los satura.
const limiteGeo = limitador({
  ventanaMs: 60 * 1000,
  maximo: 30,
  porUsuario: true,
  mensaje: "Demasiadas consultas de ubicación. Esperá un minuto.",
})

module.exports = { cabecerasSeguridad, cabecerasArchivosSubidos, limiteLogin, limiteRegistro, limiteReportes, limiteGeo }
