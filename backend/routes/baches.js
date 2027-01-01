const express = require("express")
const multer = require("multer")
const path = require("path")
const fs = require("fs")
const { cola } = require("../services/colaAnalisis")
const { guardarImagen, guardarVideo } = require("../services/archivosService")
const { almacen } = require("../services/almacen")
const { leerCoordenadas, geocodificarDireccion, direccionDesdeCoordenadas, obtenerRuta } = require("../services/geoService")
const reportesRepo = require("../db/reportesRepo")
const { requireAuth, requireStaff, leerId } = require("../middleware/auth")
const { limiteReportes, limiteGeo } = require("../middleware/seguridad")

const router = express.Router()

const VIDEO_EXTS = /\.(mp4|mov|mkv|webm|avi|flv|wmv)$/i
const IMAGE_EXTS = /\.(jpe?g|png|webp|gif|bmp)$/i
// Extensión con la que se guarda la foto de una reparación según su tipo MIME
// (solo formatos de imagen que el navegador muestra sin ejecutar nada: nada
// de SVG ni HTML).
const EXT_POR_MIME = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
}
// Ruta absoluta y configurable (ver config/rutas.js).
const { TEMP_DIR } = require("../config/rutas")

// Un archivo ya guardado cuyo reporte no llegó a la base no debe quedar suelto.
async function borrarGuardado(nombre) {
  try {
    if (nombre) await almacen().borrar(nombre)
  } catch (err) {
    console.error(`No se pudo borrar ${nombre}:`, err.message)
  }
}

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

// La constancia de una reparación es siempre una foto: un video no aporta
// nada acá y evita subidas de 50MB desde el celular del trabajador en la
// calle.
const uploadFotoReparacion = multer({
  dest: TEMP_DIR,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
  fileFilter(req, file, cb) {
    if (extensionDe(file)) {
      cb(null, true)
    } else {
      cb(new Error("La evidencia de la reparación tiene que ser una foto."))
    }
  },
}).single("foto")

// La cámara del celular a veces manda el archivo sin nombre útil ("blob",
// "image"), así que si no hay extensión se deduce del tipo MIME: sin ella,
// express.static serviría la foto sin Content-Type y el navegador no la
// mostraría. Devuelve null si no es un formato de imagen permitido.
function extensionDe(archivo) {
  const ext = path.extname(archivo.originalname || "").toLowerCase()
  if (ext) return IMAGE_EXTS.test(ext) ? ext : null
  return EXT_POR_MIME[(archivo.mimetype || "").toLowerCase()] ?? null
}

// Cuánto texto se le pide al trabajador sobre lo que usó: suficiente para que
// no pueda despachar el campo con "ok", pero sin convertirlo en un informe.
const MIN_MATERIALES = 5
const MAX_MATERIALES = 500
const ERROR_GPS = "La latitud debe estar entre -90 y 90 y la longitud entre -180 y 180."
const MAX_COMENTARIO_INCIDENTE = 500
const MAX_DIRECCION = 300
// Tope de reportes esperando a la IA: más allá de eso la espera sería de
// horas y conviene avisarle al vecino en vez de aceptar el reporte.
const MAX_EN_COLA = Math.max(1, Number.parseInt(process.env.COLA_MAXIMA, 10) || 200)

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
    // Un reporte rechazado ya no tiene foto: se borró al ver que no era un bache.
    archivo_url: row.analisis_estado === "rechazado" ? null : `/archivos-baches/${row.archivo_path}`,
    archivo_tipo: row.archivo_tipo,
    creado_en: row.creado_en,
    reparado_en: row.reparado_en,
    reparado_por: row.reparado_por ?? null,
    reparacion_foto_url: row.reparacion_foto_path ? `/archivos-baches/${row.reparacion_foto_path}` : null,
    reparacion_materiales: row.reparacion_materiales ?? null,
    reparacion_confirmada: row.reparacion_confirmada,
    en_progreso_por: row.en_progreso_por ?? null,
    en_progreso_hasta: row.en_progreso_hasta ?? null,
    ...(row.usuario_nombre ? { usuario_nombre: row.usuario_nombre, usuario_email: row.usuario_email } : {}),
    ...(row.reparado_por_nombre ? { reparado_por_nombre: row.reparado_por_nombre } : {}),
  }
}

// Lo que ve quien cargó el reporte (y el personal): incluye el comentario y
// cómo va el análisis de la IA.
async function shapeReportePrivado(row) {
  const estado = row.analisis_estado ?? "listo"
  return {
    ...shapeReporte(row),
    comentario_incidente: row.comentario_incidente,
    analisis_estado: estado,
    analisis_posicion: estado === "pendiente" || estado === "analizando" ? await reportesRepo.posicionEnCola(row.id) : null,
  }
}

// Los mapas piden la lista cada pocos segundos. Si nada cambió desde la última
// vez, se responde 304 sin consultar la base ni mandar la lista de nuevo. La
// versión incluye la cuenta porque cada respuesta trae su propio voto.
async function sinCambios(req, res, next) {
  const etiqueta = `W/"${await reportesRepo.versionDatos()}-${req.usuario.id}"`
  res.set("ETag", etiqueta)
  res.set("Cache-Control", "private, no-cache")
  const recibidas = (req.headers["if-none-match"] || "").split(",").map((e) => e.trim())
  if (recibidas.includes(etiqueta)) return res.status(304).end()
  next()
}

// Agrega a cada reporte el conteo de votos de su reparación y el voto de quien
// consulta, para que el frontend sepa si ya respondió.
async function conVotos(reportes, usuarioId, forma) {
  const votos = await reportesRepo.votosAbiertos(usuarioId)
  return Promise.all(reportes.map(async (row) => ({ ...(await forma(row)), ...reportesRepo.resumenVotos(votos.get(row.id)) })))
}

async function unoConVotos(reporte, usuarioId) {
  return (await conVotos([reporte], usuarioId, shapeReportePrivado))[0]
}

router.post("/baches", requireAuth, limiteReportes, (req, res) => {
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
      res.status(500).json({ error: "No se pudo guardar el reporte. Intentá de nuevo en unos minutos." })
    }
  })
})

async function procesarReporte(req, res, archivo) {
  const direccion = typeof req.body.direccion === "string" ? req.body.direccion.trim() : ""
  if (!direccion) {
    borrarSiExiste(archivo.path)
    return res.status(400).json({ error: "La dirección es obligatoria." })
  }
  if (direccion.length > MAX_DIRECCION) {
    borrarSiExiste(archivo.path)
    return res.status(400).json({ error: `La dirección no puede superar los ${MAX_DIRECCION} caracteres.` })
  }

  const comentario = req.body.comentario_incidente ?? ""
  if (typeof comentario !== "string" || comentario.length > MAX_COMENTARIO_INCIDENTE) {
    borrarSiExiste(archivo.path)
    return res.status(400).json({ error: `El comentario del incidente debe ser un texto de hasta ${MAX_COMENTARIO_INCIDENTE} caracteres.` })
  }

  const { latitud, longitud } = req.body
  const gps = leerCoordenadas(latitud, longitud)
  if ((latitud !== undefined || longitud !== undefined) && !gps) {
    borrarSiExiste(archivo.path)
    return res.status(400).json({ error: ERROR_GPS })
  }

  if (await reportesRepo.contarEnCola() >= MAX_EN_COLA) {
    borrarSiExiste(archivo.path)
    res.set("Retry-After", "600")
    return res.status(503).json({ error: "Hay muchos reportes esperando el análisis. Probá de nuevo en unos minutos." })
  }

  const nombreOriginal = archivo.originalname || ""
  const esVideo = VIDEO_EXTS.test(nombreOriginal) || archivo.mimetype.startsWith("video/")
  const rutaArchivo = path.resolve(archivo.path)

  const ubicacion = gps ?? await geocodificarDireccion(direccion)

  if (!ubicacion) {
    borrarSiExiste(archivo.path)
    return res.status(422).json({ error: "No se pudo ubicar esa dirección en el mapa. Verificala e intentá de nuevo." })
  }

  // Se guarda una copia sin metadatos (ubicación GPS de quien sacó la foto,
  // modelo del teléfono): el archivo queda visible para todos en el mapa.
  let nombrePersistido
  try {
    nombrePersistido = esVideo
      ? await guardarVideo(rutaArchivo, path.extname(nombreOriginal) || ".mp4")
      : await guardarImagen(rutaArchivo)
  } catch {
    borrarSiExiste(rutaArchivo)
    return res.status(400).json({ error: esVideo
      ? "No se pudo leer el video. Probá con otro archivo (MP4 o MOV)."
      : "No se pudo leer la foto. Probá con otra imagen (JPG o PNG)." })
  }
  borrarSiExiste(rutaArchivo)

  // El reporte queda en la cola y la IA lo analiza después: el vecino no
  // espera, y la pantalla le va mostrando el estado.
  let reporte
  try {
    reporte = await reportesRepo.crear({
      usuario_id: req.usuario.id,
      archivo_path: nombrePersistido,
      archivo_tipo: esVideo ? "video" : "imagen",
      direccion,
      latitud: ubicacion.lat,
      longitud: ubicacion.lon,
      comentario_incidente: comentario.trim() || null,
      analisis_estado: "pendiente",
    })
  } catch (err) {
    await borrarGuardado(nombrePersistido)
    throw err
  }
  cola().avisar()

  res.status(202).json(await unoConVotos(reporte, req.usuario.id))
}

router.get("/baches/direccion-actual", requireAuth, limiteGeo, async (req, res) => {
  const gps = leerCoordenadas(req.query.lat, req.query.lon)
  if (!gps) {
    return res.status(400).json({ error: ERROR_GPS })
  }

  try {
    const direccion = await direccionDesdeCoordenadas(gps.lat, gps.lon)
    res.json({ direccion })
  } catch (err) {
    console.error("Error en /api/baches/direccion-actual:", err)
    res.status(502).json({ error: "No se pudo obtener la dirección de tu ubicación." })
  }
})

// Ruta óptima para el personal de mantenimiento hacia un bache: solo
// admin/trabajador la necesitan para su flujo de reparación.
router.get("/baches/ruta", requireStaff, limiteGeo, async (req, res) => {
  const origen = leerCoordenadas(req.query.origenLat, req.query.origenLon)
  const destino = leerCoordenadas(req.query.destinoLat, req.query.destinoLon)
  if (!origen || !destino) {
    return res.status(400).json({ error: `Coordenadas de ${origen ? "destino" : "origen"} inválidas. ${ERROR_GPS}` })
  }

  try {
    const ruta = await obtenerRuta(origen, destino)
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
router.get("/baches/publicos", requireAuth, sinCambios, async (req, res) => {
  res.json(await conVotos(await reportesRepo.listarPublicos(), req.usuario.id, shapeReporte))
})

router.get("/baches/mis-reportes", requireAuth, sinCambios, async (req, res) => {
  res.json(await conVotos(await reportesRepo.listarPorUsuario(req.usuario.id), req.usuario.id, shapeReportePrivado))
})

router.get("/baches/todos", requireStaff, sinCambios, async (req, res) => {
  res.json(await conVotos(await reportesRepo.listarTodos(), req.usuario.id, shapeReportePrivado))
})

// Reclama (o renueva) un bache como "en progreso" para el modo seguimiento:
// mientras el reclamo esté vigente, otros trabajadores no lo ven como
// candidato. El trabajador lo renueva periódicamente mientras lo tiene como
// objetivo; si deja de renovarlo (cerró la pestaña, cambió de bache), expira
// solo y vuelve a estar disponible para cualquiera.
router.post("/baches/:id/reclamar", requireStaff, async (req, res) => {
  const id = leerId(req.params.id)
  if (!id) return res.status(404).json({ error: "Reporte no encontrado." })
  const reporte = await reportesRepo.reclamar(id, req.usuario.id)
  if (!reporte) {
    return res.status(409).json({ error: "Otro trabajador ya está atendiendo este bache." })
  }
  res.json(await unoConVotos(reporte, req.usuario.id))
})

router.post("/baches/:id/liberar", requireStaff, async (req, res) => {
  const id = leerId(req.params.id)
  if (id) await reportesRepo.liberar(id, req.usuario.id)
  res.json({ ok: true })
})

// Cierre de un bache. El trabajador tiene que dejar constancia obligatoria de
// su trabajo (foto del bache ya reparado + qué materiales usó); el admin
// conserva el marcado directo de un clic, porque su rol es de supervisión y a
// veces cierra reportes que no reparó él.
// Un reporte puntual, para seguir su análisis: solo quien lo cargó o el personal.
router.get("/baches/:id", requireAuth, async (req, res) => {
  const id = leerId(req.params.id)
  const reporte = id && await reportesRepo.buscarPorId(id)
  const esStaff = ["admin", "trabajador"].includes(req.usuario.rol)
  if (!reporte || (reporte.usuario_id !== req.usuario.id && !esStaff)) {
    return res.status(404).json({ error: "Reporte no encontrado." })
  }
  res.set("Cache-Control", "no-store")
  res.json(await unoConVotos(reporte, req.usuario.id))
})

router.patch("/baches/:id/reparado", requireStaff, (req, res) => {
  uploadFotoReparacion(req, res, async (uploadErr) => {
    if (uploadErr) {
      const mensaje = uploadErr.code === "LIMIT_FILE_SIZE"
        ? "La foto es demasiado grande (máximo 15MB)."
        : uploadErr.message || "No se pudo subir la foto de la reparación."
      return res.status(400).json({ error: mensaje })
    }

    const foto = req.file
    try {
      await procesarReparacion(req, res, foto)
    } catch (err) {
      console.error(`Error en /api/baches/${req.params.id}/reparado:`, err)
      borrarSiExiste(foto?.path)
      res.status(500).json({ error: "No se pudo registrar la reparación." })
    }
  })
})

async function procesarReparacion(req, res, foto) {
  const esTrabajador = req.usuario.rol === "trabajador"
  // `req.body` queda sin definir cuando el pedido no trae cuerpo (el marcado
  // de un clic del admin): ni multer ni express.json() lo inicializan si no
  // hay Content-Type que les corresponda.
  const materiales = typeof req.body?.materiales === "string" ? req.body.materiales.trim() : ""

  if (esTrabajador && !foto) {
    return res.status(400).json({ error: "Tenés que adjuntar una foto del bache ya reparado." })
  }
  if (esTrabajador && materiales.length < MIN_MATERIALES) {
    borrarSiExiste(foto?.path)
    return res.status(400).json({
      error: "Describí brevemente los materiales y elementos que usaste en la reparación.",
    })
  }
  if (materiales.length > MAX_MATERIALES) {
    borrarSiExiste(foto?.path)
    return res.status(400).json({ error: `La descripción no puede superar los ${MAX_MATERIALES} caracteres.` })
  }

  const id = leerId(req.params.id)
  const actual = id && await reportesRepo.buscarPorId(id)
  if (!actual) {
    borrarSiExiste(foto?.path)
    return res.status(404).json({ error: "Reporte no encontrado." })
  }
  if (actual.analisis_estado !== "listo") {
    borrarSiExiste(foto?.path)
    return res.status(409).json({ error: "Este reporte todavía no fue analizado o no es un bache." })
  }

  let fotoPersistida = null
  if (foto) {
    try {
      fotoPersistida = await guardarImagen(path.resolve(foto.path))
    } catch {
      borrarSiExiste(foto.path)
      return res.status(400).json({ error: "No se pudo leer la foto. Probá con otra imagen (JPG o PNG)." })
    }
    borrarSiExiste(foto.path)
  }

  let reporte
  try {
    reporte = await reportesRepo.marcarReparado(id, {
      usuario_id: req.usuario.id,
      foto_path: fotoPersistida,
      materiales: materiales || null,
    })
  } catch (err) {
    await borrarGuardado(fotoPersistida)
    throw err
  }
  if (!reporte) {
    await borrarGuardado(fotoPersistida)
    return res.status(404).json({ error: "Reporte no encontrado." })
  }
  res.json(await unoConVotos(reporte, req.usuario.id))
}

const ERRORES_VOTO = {
  "no-encontrado": [404, "Reporte no encontrado."],
  cerrada: [409, "Esta reparación ya no está pendiente de confirmación."],
  "ya-voto": [409, "Ya respondiste sobre esta reparación."],
  propia: [403, "No podés confirmar una reparación que hiciste vos."],
}

// Cada vecino vota una vez por reparación; el estado cambia recién cuando
// varios coinciden (ver VOTOS_CONFIRMACION en reportesRepo).
function votarReparacion(voto) {
  return async (req, res) => {
    const id = leerId(req.params.id)
    const resultado = id ? await reportesRepo.votar(id, req.usuario.id, voto) : { error: "no-encontrado" }
    if (resultado.reporte) return res.json(resultado.reporte)
    const [estado, error] = ERRORES_VOTO[resultado.error]
    return res.status(estado).json({ error })
  }
}

router.post("/baches/:id/confirmar-reparacion", requireAuth, votarReparacion("reparado"))
router.patch("/baches/:id/rechazar-reparacion", requireAuth, votarReparacion("roto"))

module.exports = router
