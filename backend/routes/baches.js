const express = require("express")
const multer = require("multer")
const path = require("path")
const fs = require("fs")
const crypto = require("crypto")
const { analizarBache } = require("../services/bacheService")
const { geocodificarDireccion, direccionDesdeCoordenadas, obtenerRuta } = require("../services/geoService")
const reportesRepo = require("../db/reportesRepo")
const { requireAuth, requireStaff } = require("../middleware/auth")

const router = express.Router()

const VIDEO_EXTS = /\.(mp4|mov|mkv|webm|avi|flv|wmv)$/i
const IMAGE_EXTS = /\.(jpe?g|png|webp|gif|bmp)$/i
const UPLOADS_DIR = path.resolve(__dirname, "../uploads_baches")
// Ruta absoluta (antes era la cadena relativa "actualizar/", que multer
// resolvía contra el cwd del proceso: si el servidor se arrancaba desde otro
// directorio, la carpeta terminaba en un lugar distinto al esperado).
const TEMP_DIR = path.resolve(__dirname, "../actualizar")

function borrarSiExiste(rutaArchivo) {
  try {
    if (rutaArchivo && fs.existsSync(rutaArchivo)) fs.unlinkSync(rutaArchivo)
  } catch (err) {
    console.error("No se pudo borrar el archivo temporal:", err)
  }
}

// Nada debería persistir en TEMP_DIR entre arranques del servidor: es
// almacenamiento transitorio durante el análisis de un único reporte. Si hay
// algo ahí al iniciar, es basura de una subida que se interrumpió antes de
// poder autolimpiarse (crash, reinicio manual durante el análisis, etc.).
function limpiarTemporalesHuerfanos() {
  if (!fs.existsSync(TEMP_DIR)) return
  for (const nombre of fs.readdirSync(TEMP_DIR)) {
    borrarSiExiste(path.join(TEMP_DIR, nombre))
  }
}
limpiarTemporalesHuerfanos()

const upload = multer({
  dest: TEMP_DIR,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || "")
    if (IMAGE_EXTS.test(ext) || VIDEO_EXTS.test(ext)) {
      cb(null, true)
    } else {
      cb(new Error("Formato de archivo no soportado. Subí una imagen o video."))
    }
  },
})
const uploadArchivo = upload.single("archivo")

function shapeReporte(row) {
  return {
    id: row.id,
    direccion: row.direccion,
    latitud: row.latitud,
    longitud: row.longitud,
    nivel_peligro: row.nivel_peligro,
    categoria: row.categoria,
    dimension_estimada: row.dimension_estimada,
    profundidad_estimada: row.profundidad_estimada,
    ubicacion_en_via: row.ubicacion_en_via,
    descripcion: row.descripcion,
    riesgos: row.riesgos,
    recomendacion: row.recomendacion,
    estado: row.estado,
    archivo_url: `/archivos-baches/${row.archivo_path}`,
    archivo_tipo: row.archivo_tipo,
    creado_en: row.creado_en,
    reparado_en: row.reparado_en,
    en_progreso_por: row.en_progreso_por ?? null,
    en_progreso_hasta: row.en_progreso_hasta ?? null,
    ...(row.usuario_nombre ? { usuario_nombre: row.usuario_nombre, usuario_email: row.usuario_email } : {}),
  }
}

router.post("/baches", requireAuth, (req, res) => {
  uploadArchivo(req, res, async (uploadErr) => {
    if (uploadErr) {
      const mensaje = uploadErr.code === "LIMIT_FILE_SIZE"
        ? "El archivo es demasiado grande (máximo 50MB)."
        : uploadErr.message || "No se pudo subir el archivo."
      return res.status(400).json({ error: mensaje })
    }

    const archivo = req.file
    try {
      if (!archivo) {
        return res.status(400).json({ error: "Debes subir una imagen o video del bache." })
      }

      await procesarReporte(req, res, archivo)
    } catch (err) {
      console.error("Error en /api/baches:", err)
      borrarSiExiste(archivo?.path)
      res.status(500).json({ error: "Error al analizar el bache: " + (err.message || "error desconocido") })
    }
  })
})

async function procesarReporte(req, res, archivo) {
  const direccion = (req.body.direccion || "").trim()
  if (!direccion) {
    borrarSiExiste(archivo.path)
    return res.status(400).json({ error: "La dirección es obligatoria." })
  }

  // Si el frontend ya mandó coordenadas GPS precisas (geolocalización del
  // celular), se usan directamente y se evita re-geocodificar la dirección
  // escrita/derivada, que podría ubicar el punto de forma menos exacta.
  const latGPS = parseFloat(req.body.latitud)
  const lonGPS = parseFloat(req.body.longitud)
  const tieneCoordenadasGPS = !Number.isNaN(latGPS) && !Number.isNaN(lonGPS)

  const ubicacion = tieneCoordenadasGPS
    ? { lat: latGPS, lon: lonGPS }
    : await geocodificarDireccion(direccion)

  if (!ubicacion) {
    borrarSiExiste(archivo.path)
    return res.status(422).json({ error: "No se pudo ubicar esa dirección en el mapa. Verificala e intentá de nuevo." })
  }

  const nombreOriginal = archivo.originalname || ""
  const esVideo = VIDEO_EXTS.test(nombreOriginal) || archivo.mimetype.startsWith("video/")
  const rutaArchivo = path.resolve(archivo.path)

  console.log(`=== ANÁLISIS DE BACHE === archivo: ${nombreOriginal}, esVideo: ${esVideo}, direccion: ${direccion}`)

  const analisis = await analizarBache(rutaArchivo, esVideo)

  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true })
  const nombrePersistido = `${crypto.randomUUID()}${path.extname(nombreOriginal)}`
  // OneDrive sincroniza esta carpeta y a veces bloquea el archivo apenas se
  // crea; copiar + borrar es más tolerante a eso que un rename atómico.
  fs.copyFileSync(rutaArchivo, path.join(UPLOADS_DIR, nombrePersistido))
  borrarSiExiste(rutaArchivo)

  const reporte = reportesRepo.crear({
    usuario_id: req.usuario.id,
    archivo_path: nombrePersistido,
    archivo_tipo: esVideo ? "video" : "imagen",
    direccion,
    latitud: ubicacion.lat,
    longitud: ubicacion.lon,
    nivel_peligro: analisis.nivel_peligro ?? null,
    categoria: analisis.categoria ?? null,
    dimension_estimada: analisis.dimension_estimada ?? null,
    profundidad_estimada: analisis.profundidad_estimada ?? null,
    ubicacion_en_via: analisis.ubicacion_en_via ?? null,
    descripcion: analisis.descripcion ?? null,
    riesgos: analisis.riesgos ?? null,
    recomendacion: analisis.recomendacion ?? null,
  })

  res.status(201).json(shapeReporte(reporte))
}

router.get("/baches/direccion-actual", requireAuth, async (req, res) => {
  const lat = parseFloat(req.query.lat)
  const lon = parseFloat(req.query.lon)
  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return res.status(400).json({ error: "Coordenadas inválidas." })
  }

  try {
    const direccion = await direccionDesdeCoordenadas(lat, lon)
    res.json({ direccion })
  } catch (err) {
    console.error("Error en /api/baches/direccion-actual:", err)
    res.status(502).json({ error: "No se pudo obtener la dirección de tu ubicación." })
  }
})

// Ruta óptima para el personal de mantenimiento hacia un bache: solo
// admin/trabajador la necesitan para su flujo de reparación.
router.get("/baches/ruta", requireStaff, async (req, res) => {
  const origenLat = parseFloat(req.query.origenLat)
  const origenLon = parseFloat(req.query.origenLon)
  const destinoLat = parseFloat(req.query.destinoLat)
  const destinoLon = parseFloat(req.query.destinoLon)

  if ([origenLat, origenLon, destinoLat, destinoLon].some(Number.isNaN)) {
    return res.status(400).json({ error: "Coordenadas de origen o destino inválidas." })
  }

  try {
    const ruta = await obtenerRuta({ lat: origenLat, lon: origenLon }, { lat: destinoLat, lon: destinoLon })
    if (!ruta) {
      return res.status(422).json({ error: "No se encontró una ruta hacia ese bache." })
    }
    res.json(ruta)
  } catch (err) {
    console.error("Error en /api/baches/ruta:", err)
    res.status(502).json({ error: "No se pudo calcular la ruta." })
  }
})

// Mapa en vivo: cualquier usuario autenticado puede ver los reportes de
// todos (para detectar baches cercanos mientras se mueve), pero sin el
// nombre/email del vecino que los cargó, a diferencia de /baches/todos.
router.get("/baches/publicos", requireAuth, (req, res) => {
  const reportes = reportesRepo.listarPublicos()
  res.json(reportes.map(shapeReporte))
})

router.get("/baches/mis-reportes", requireAuth, (req, res) => {
  const reportes = reportesRepo.listarPorUsuario(req.usuario.id)
  res.json(reportes.map(shapeReporte))
})

router.get("/baches/todos", requireStaff, (req, res) => {
  const reportes = reportesRepo.listarTodos()
  res.json(reportes.map(shapeReporte))
})

// Reclama (o renueva) un bache como "en progreso" para el modo seguimiento:
// mientras el reclamo esté vigente, otros trabajadores no lo ven como
// candidato. El trabajador lo renueva periódicamente mientras lo tiene como
// objetivo; si deja de renovarlo (cerró la pestaña, cambió de bache), expira
// solo y vuelve a estar disponible para cualquiera.
router.post("/baches/:id/reclamar", requireStaff, (req, res) => {
  const reporte = reportesRepo.reclamar(req.params.id, req.usuario.id)
  if (!reporte) {
    return res.status(409).json({ error: "Otro trabajador ya está atendiendo este bache." })
  }
  res.json(shapeReporte(reporte))
})

router.post("/baches/:id/liberar", requireStaff, (req, res) => {
  reportesRepo.liberar(req.params.id, req.usuario.id)
  res.json({ ok: true })
})

router.patch("/baches/:id/reparado", requireStaff, (req, res) => {
  const reporte = reportesRepo.marcarReparado(req.params.id)
  if (!reporte) {
    return res.status(404).json({ error: "Reporte no encontrado." })
  }
  res.json({ id: reporte.id, estado: reporte.estado, reparado_en: reporte.reparado_en })
})

// Cualquier vecino puede desmentir una reparación marcada por el admin: el
// reporte vuelve a "pendiente" para que se repare de verdad.
router.patch("/baches/:id/rechazar-reparacion", requireAuth, (req, res) => {
  const reporte = reportesRepo.rechazarReparacion(req.params.id)
  if (!reporte) {
    return res.status(404).json({ error: "El reporte no existe o no está marcado como reparado." })
  }
  res.json({ id: reporte.id, estado: reporte.estado })
})

module.exports = router
