// Importar módulos necesarios
// Se busca el .env junto a este archivo, así funciona aunque el servidor se
// arranque desde otra carpeta.
require("dotenv").config({ path: require("path").join(__dirname, ".env"), quiet: true })
const crypto = require("crypto")
const express = require("express")
const cors = require("cors")
const compression = require("compression")
const path = require("path")

const EN_PRODUCCION = process.env.NODE_ENV === "production"

if (!process.env.JWT_SECRET) {
  // En producción una clave temporal cerraría la sesión de todos en cada
  // reinicio (y pm2 reinicia ante cualquier error): mejor no arrancar.
  if (EN_PRODUCCION) {
    console.error("Falta JWT_SECRET en backend/.env. En producción es obligatoria.")
    process.exit(1)
  }
  process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex")
  console.warn("JWT_SECRET no definido en .env: se generó uno temporal. Las sesiones se invalidarán al reiniciar el servidor. Definí JWT_SECRET en backend/.env para que persistan.")
}

const authRouter = require("./routes/auth")
const bachesRouter = require("./routes/baches")
const usuariosRouter = require("./routes/usuarios")
const { iniciarSincronizacionPages } = require("./services/sincronizacionPages")
const { cabecerasSeguridad } = require("./middleware/seguridad")
const db = require("./db/database")
const { almacen } = require("./services/almacen")
const { iniciarRespaldos } = require("./services/respaldo")
const { estadoDeSalud } = require("./services/salud")
const { cola } = require("./services/colaAnalisis")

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

// Servir las fotos/videos de los reportes (desde el disco o desde R2, según
// backend/.env). Si falta la configuración de R2, el servidor no arranca.
let archivos
try {
  archivos = almacen()
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
app.use("/archivos-baches", archivos.servir)

// Chequeo de salud para pm2, Cloudflare o un monitor externo (UptimeRobot,
// etc.): 200 si el servidor y la base responden, 503 si no.
app.get("/api/salud", async (req, res) => {
  const salud = await estadoDeSalud()
  res.set("Cache-Control", "no-store")
  res.status(salud.ok ? 200 : 503).json(salud)
})

// Usar las rutas de la API bajo /api
app.use("/api", authRouter)
app.use("/api", bachesRouter)
app.use("/api", usuariosRouter)

// Una ruta de la API que no existe responde JSON, no el index.html.
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Ruta no encontrada." })
})

// El resto de rutas (que no sean /api ni archivos-baches) las resuelve el
// router de React en el cliente, así que siempre se sirve el index.html.
app.get(/^\/(?!api|archivos-baches).*/, (req, res) => {
  res.sendFile(path.join(FRONTEND_DIST, "index.html"), (err) => {
    if (err && !res.headersSent) {
      res.status(503).type("text").send("Falta compilar el frontend: corré npm run build en la carpeta frontend.")
    }
  })
})

// Errores que llegan hasta Express (por ejemplo, un JSON mal formado): se
// responde en JSON y sin el detalle interno, que solo va al log.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const estado = err.status || err.statusCode || 500
  if (estado >= 500) console.error(`Error en ${req.method} ${req.originalUrl}:`, err)
  res.status(estado).json({ error: estado >= 500 ? "Error interno del servidor." : "Pedido inválido." })
})

const PORT = Number(process.env.PORT) || 5000
// Con un túnel o un proxy en la misma máquina conviene HOST=127.0.0.1, así
// nadie entra directo al puerto saltándose el HTTPS.
const HOST = process.env.HOST?.trim() || undefined

let servidor = null

// Primero la base (crea las tablas si es la primera vez); recién después se
// aceptan pedidos. Sin base, no tiene sentido arrancar: pm2 lo reintenta.
db.listo
  .then(() => {
    servidor = app.listen(PORT, HOST, () => {
      console.log(`Servidor iniciado en http://${HOST || "localhost"}:${PORT}${EN_PRODUCCION ? " (producción)" : ""}`)
      console.log(`Base de datos: ${db.descripcion} · archivos en ${archivos.descripcion}`)
      iniciarSincronizacionPages()
      iniciarRespaldos()
      cola().iniciar()
      // Avisa a pm2 (wait_ready) que ya acepta pedidos.
      process.send?.("ready")
    })
  })
  .catch((err) => {
    console.error(`No se pudo conectar con la base (${db.descripcion}): ${err.message}`)
    console.error("¿Está corriendo PostgreSQL? Con Docker: docker compose up -d (en la carpeta backend).")
    process.exit(1)
  })

// Apagado ordenado: deja terminar los pedidos en curso (hasta 10 s), cierra la
// base y sale. Lo usan pm2 al reiniciar y Ctrl+C.
let apagando = false
function apagar(motivo, codigo = 0) {
  if (apagando) return
  apagando = true
  console.log(`Apagando el servidor (${motivo})…`)
  // Lo que se esté analizando vuelve a la cola al arrancar de nuevo.
  cola().detener()
  const forzar = setTimeout(() => process.exit(codigo), 10000)
  forzar.unref()
  const cerrarBase = async () => {
    try {
      await db.cerrar()
    } catch (err) {
      console.error("No se pudo cerrar la base:", err)
    }
    process.exit(codigo)
  }
  if (!servidor) return cerrarBase()
  servidor.close(cerrarBase)
  servidor.closeIdleConnections()
}

process.on("SIGINT", () => apagar("SIGINT"))
process.on("SIGTERM", () => apagar("SIGTERM"))
// En Windows pm2 avisa el apagado con un mensaje (shutdown_with_message).
process.on("message", (mensaje) => {
  if (mensaje === "shutdown") apagar("pm2")
})

// Después de un error no capturado el proceso puede quedar en un estado
// inconsistente: se registra, se apaga y pm2 lo vuelve a levantar limpio.
process.on("uncaughtException", (err) => {
  console.error("Error no capturado:", err)
  apagar("error no capturado", 1)
})
process.on("unhandledRejection", (motivo) => {
  console.error("Promesa rechazada sin manejar:", motivo)
  apagar("promesa rechazada", 1)
})
