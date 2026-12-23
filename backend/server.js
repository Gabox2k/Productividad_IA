// Importar módulos necesarios
// Se busca el .env junto a este archivo, así funciona aunque el servidor se
// arranque desde otra carpeta.
require("dotenv").config({ path: require("path").join(__dirname, ".env"), quiet: true })
const crypto = require("crypto")
const express = require("express")
const cors = require("cors")
const compression = require("compression")
const path = require("path")

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex")
  console.warn("JWT_SECRET no definido en .env: se generó uno temporal. Las sesiones se invalidarán al reiniciar el servidor. Definí JWT_SECRET en backend/.env para que persistan.")
}

const authRouter = require("./routes/auth")
const bachesRouter = require("./routes/baches")
const usuariosRouter = require("./routes/usuarios")
const { iniciarSincronizacionPages } = require("./services/sincronizacionPages")
const { cabecerasSeguridad, cabecerasArchivosSubidos } = require("./middleware/seguridad")
const { UPLOADS_DIR, DATA_DIR } = require("./config/rutas")
const { iniciarRespaldos } = require("./services/respaldo")

const app = express()
app.disable("x-powered-by")

// Detrás de un proxy (nginx, Cloudflare, etc.) hay que indicarlo para que el
// límite de pedidos vea la IP real del vecino y no la del proxy.
if (process.env.TRUST_PROXY) {
  const valor = process.env.TRUST_PROXY.trim()
  app.set("trust proxy", /^\d+$/.test(valor) ? Number(valor) : valor)
}

app.use(cabecerasSeguridad)
// gzip para JSON, HTML y JS (las fotos ya vienen comprimidas y se saltean).
app.use(compression())

// El frontend se sirve desde este mismo servidor (y en desarrollo pasa por el
// proxy de Vite), así que no necesita CORS. Solo se habilita para los
// orígenes que se listen en CORS_ORIGIN, separados por coma.
const origenesPermitidos = (process.env.CORS_ORIGIN || "").split(",").map((o) => o.trim()).filter(Boolean)
if (origenesPermitidos.length) {
  app.use(cors({ origin: origenesPermitidos }))
}

app.use(express.json({ limit: "100kb" }))
app.use(express.urlencoded({ extended: false, limit: "100kb" }))

// Servir el build de producción del frontend (React + Vite)
const FRONTEND_DIST = path.join(__dirname, "../frontend/dist")
app.use(express.static(FRONTEND_DIST))

// Servir las fotos/videos persistidos de los reportes de baches
app.use("/archivos-baches", express.static(UPLOADS_DIR, {
  dotfiles: "deny",
  index: false,
  setHeaders: cabecerasArchivosSubidos,
}))

// Usar las rutas de la API bajo /api
app.use("/api", authRouter)
app.use("/api", bachesRouter)
app.use("/api", usuariosRouter)

// El resto de rutas (que no sean /api ni archivos-baches) las resuelve el
// router de React en el cliente, así que siempre se sirve el index.html.
app.get(/^\/(?!api|archivos-baches).*/, (req, res) => {
  res.sendFile(path.join(FRONTEND_DIST, "index.html"))
})

// Puerto del servidor
const PORT = Number(process.env.PORT) || 5000
// Iniciar el servidor
app.listen(PORT, () => {
  console.log(`Servidor iniciado en http://localhost:${PORT}`)
  console.log(`Base de datos en ${DATA_DIR} · archivos en ${UPLOADS_DIR}`)
  iniciarSincronizacionPages()
  iniciarRespaldos()
})

// Manejar excepciones no capturadas
process.on('uncaughtException', (err) => {
  console.error('Error no capturado:', err)
})

// Manejar promesas rechazadas no manejadas
process.on('unhandledRejection', (reason) => {
  console.error('Promise rechazada:', reason)
})
