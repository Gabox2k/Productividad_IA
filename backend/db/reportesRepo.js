const db = require("./database")

// Cuánto dura un reclamo de "en progreso" sin renovarse antes de liberarse
// solo. Da margen de sobra frente al intervalo de renovación del frontend
// (~20s) para tolerar cortes de red breves sin perder el bache.
const TTL_RECLAMO_SEGUNDOS = 60

// Cuántos vecinos distintos tienen que coincidir para cerrar la consulta de
// una reparación ("está reparado") o para reabrir el bache ("sigue roto").
// Así una sola cuenta no puede cambiar el estado para todos.
const VOTOS_NECESARIOS = Math.max(1, Number.parseInt(process.env.VOTOS_CONFIRMACION, 10) || 3)

// Cambia cada vez que se escribe algo en la base (cualquier tabla, desde
// cualquier proceso): sirve para saber si un listado puede haber cambiado sin
// volver a armarlo. La secuencia la avanzan los triggers de database.js.
const ARRANQUE = Date.now().toString(36)
async function versionDatos() {
  const { last_value, is_called } = await db.uno("SELECT last_value, is_called FROM version_datos")
  return `${ARRANQUE}-${is_called ? last_value : 0}`
}

const CAMPOS_CREAR = [
  "usuario_id", "archivo_path", "archivo_tipo", "direccion", "latitud", "longitud",
  "nivel_peligro", "categoria", "dimension_estimada", "profundidad_estimada",
  "ubicacion_en_via", "descripcion", "riesgos", "recomendacion", "comentario_incidente",
  "analisis_estado", "origen_pages_id",
]

async function crear(reporte) {
  const datos = {
    comentario_incidente: null, analisis_estado: "listo", origen_pages_id: null,
    nivel_peligro: null, categoria: null, dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
    ...reporte,
  }
  return db.uno(
    `INSERT INTO reportes_baches (${CAMPOS_CREAR.join(", ")})
     VALUES (${CAMPOS_CREAR.map((_, i) => `$${i + 1}`).join(", ")})
     RETURNING *`,
    CAMPOS_CREAR.map((campo) => datos[campo])
  )
}

function buscarPorId(id, conexion = db) {
  return conexion.uno("SELECT * FROM reportes_baches WHERE id = $1", [id])
}

function listarPorUsuario(usuario_id) {
  return db.todos("SELECT * FROM reportes_baches WHERE usuario_id = $1 ORDER BY creado_en DESC, id DESC", [usuario_id])
}

function listarTodos() {
  return db.todos(`
    SELECT r.*, u.nombre AS usuario_nombre, u.email AS usuario_email,
           t.nombre AS reparado_por_nombre
    FROM reportes_baches r
    JOIN usuarios u ON u.id = r.usuario_id
    LEFT JOIN usuarios t ON t.id = r.reparado_por
    WHERE r.analisis_estado = 'listo'
    ORDER BY r.creado_en DESC, r.id DESC
  `)
}

// Para el mapa en vivo de cualquier usuario autenticado: mismos reportes,
// pero sin datos del vecino que los cargó (nombre/email quedan solo para
// la vista de administración).
function listarPublicos() {
  return db.todos("SELECT * FROM reportes_baches WHERE analisis_estado = 'listo' ORDER BY creado_en DESC, id DESC")
}

// Marca el bache como reparado y guarda la constancia de la reparación (foto
// del bache reparado, materiales usados y quién la cargó). Además libera el
// reclamo de "en progreso": el bache ya no está en la cola de nadie.
function marcarReparado(id, { usuario_id = null, foto_path = null, materiales = null } = {}) {
  return db.transaccion(async (tx) => {
    // FOR UPDATE: si dos personas lo marcan a la vez, la segunda espera y ve
    // lo que dejó la primera.
    const actual = await tx.uno("SELECT * FROM reportes_baches WHERE id = $1 FOR UPDATE", [id])
    if (!actual) return null

    // La constancia y su autor viajan juntos. Si este marcado no trae evidencia
    // (el de un clic del admin, que no la tiene como obligatoria) y ya había
    // una cargada, se conserva entera: de lo contrario el admin borraría el
    // trabajo del trabajador o quedaría figurando como quien lo hizo.
    const conservar = !foto_path && !materiales && (actual.reparacion_foto_path || actual.reparacion_materiales)
    // Una reparación nueva abre una votación nueva; volver a marcar uno que ya
    // figuraba como reparado no borra los votos que ya tenía.
    const rondaNueva = actual.estado !== "reparado" ? 1 : 0

    return tx.uno(`
      UPDATE reportes_baches
      SET estado = 'reparado',
          reparacion_ronda = reparacion_ronda + $2,
          reparacion_confirmada = CASE WHEN $2 = 1 THEN 0 ELSE reparacion_confirmada END,
          reparado_en = now(),
          reparado_por = $3,
          reparacion_foto_path = $4,
          reparacion_materiales = $5,
          en_progreso_por = NULL,
          en_progreso_hasta = NULL
      WHERE id = $1
      RETURNING *
    `, [
      id,
      rondaNueva,
      conservar ? actual.reparado_por : usuario_id,
      conservar ? actual.reparacion_foto_path : foto_path,
      conservar ? actual.reparacion_materiales : materiales,
    ])
  })
}

// Votos de la ronda actual de cada reparación que espera confirmación, y el
// voto de `usuario_id` si ya votó. Devuelve un Map por id de reporte.
async function votosAbiertos(usuario_id, conexion = db) {
  const filas = await conexion.todos(`
    SELECT v.reporte_id,
           COUNT(*) FILTER (WHERE v.voto = 'reparado')::int AS votos_reparado,
           COUNT(*) FILTER (WHERE v.voto = 'roto')::int AS votos_roto,
           MAX(CASE WHEN v.usuario_id = $1 THEN v.voto END) AS mi_voto
    FROM votos_reparacion v
    JOIN reportes_baches r ON r.id = v.reporte_id AND v.ronda = r.reparacion_ronda
    WHERE r.estado = 'reparado' AND r.reparacion_confirmada = 0
    GROUP BY v.reporte_id
  `, [usuario_id])
  return new Map(filas.map((f) => [f.reporte_id, f]))
}

function resumenVotos(votos) {
  return {
    votos_reparado: votos?.votos_reparado ?? 0,
    votos_roto: votos?.votos_roto ?? 0,
    votos_necesarios: VOTOS_NECESARIOS,
    mi_voto: votos?.mi_voto ?? null,
  }
}

// Registra el voto de un vecino sobre una reparación. Cuando una opción junta
// VOTOS_NECESARIOS votos, se decide: "reparado" cierra la consulta y "roto"
// devuelve el bache a la cola de pendientes.
function votar(id, usuario_id, voto) {
  return db.transaccion(async (tx) => {
    // FOR UPDATE: los votos simultáneos sobre el mismo bache se cuentan de a uno.
    const reporte = await tx.uno("SELECT * FROM reportes_baches WHERE id = $1 FOR UPDATE", [id])
    if (!reporte) return { error: "no-encontrado" }
    if (reporte.estado !== "reparado" || reporte.reparacion_confirmada) return { error: "cerrada" }
    if (reporte.reparado_por === usuario_id) return { error: "propia" }

    const insertado = await tx.query(`
      INSERT INTO votos_reparacion (reporte_id, ronda, usuario_id, voto) VALUES ($1, $2, $3, $4)
      ON CONFLICT DO NOTHING
    `, [reporte.id, reporte.reparacion_ronda, usuario_id, voto])
    if (insertado.rowCount === 0) return { error: "ya-voto" }

    const votos = (await votosAbiertos(usuario_id, tx)).get(reporte.id)
    if (votos.votos_reparado >= VOTOS_NECESARIOS) {
      await tx.query("UPDATE reportes_baches SET reparacion_confirmada = 1 WHERE id = $1", [reporte.id])
    } else if (votos.votos_roto >= VOTOS_NECESARIOS) {
      await tx.query("UPDATE reportes_baches SET estado = 'pendiente', reparado_en = NULL WHERE id = $1", [reporte.id])
    }

    const actualizado = await buscarPorId(reporte.id, tx)
    return {
      reporte: {
        id: actualizado.id,
        estado: actualizado.estado,
        reparacion_confirmada: actualizado.reparacion_confirmada,
        ...resumenVotos(votos),
      },
    }
  })
}

// Reclama (o renueva) un bache pendiente para un trabajador del modo
// seguimiento. Solo tiene efecto si nadie más lo tiene reclamado con un
// reclamo vigente (o si el reclamo vigente es del mismo trabajador). Devuelve
// null si otro trabajador ya lo está atendiendo.
async function reclamar(id, usuario_id) {
  const reporte = await db.uno(`
    UPDATE reportes_baches
    SET en_progreso_por = $2, en_progreso_hasta = now() + make_interval(secs => $3)
    WHERE id = $1
      AND estado = 'pendiente'
      AND analisis_estado = 'listo'
      AND (en_progreso_por IS NULL OR en_progreso_por = $2 OR en_progreso_hasta <= now())
    RETURNING *
  `, [id, usuario_id, TTL_RECLAMO_SEGUNDOS])
  return reporte ?? null
}

// Libera un reclamo antes de que expire (el trabajador cambió de objetivo o
// cerró el modo seguimiento). Solo el trabajador que lo tiene puede liberarlo.
async function liberar(id, usuario_id) {
  const { rowCount } = await db.query(
    "UPDATE reportes_baches SET en_progreso_por = NULL, en_progreso_hasta = NULL WHERE id = $1 AND en_progreso_por = $2",
    [id, usuario_id]
  )
  return rowCount > 0
}

// --- Cola de análisis ---------------------------------------------------

const CAMPOS_ANALISIS = [
  "nivel_peligro", "categoria", "dimension_estimada", "profundidad_estimada",
  "ubicacion_en_via", "descripcion", "riesgos", "recomendacion",
]

// El más antiguo que espera análisis (la cola atiende por orden de llegada).
function siguienteEnCola() {
  return db.uno("SELECT * FROM reportes_baches WHERE analisis_estado = 'pendiente' ORDER BY id LIMIT 1")
}

async function contarEnCola() {
  const { n } = await db.uno("SELECT COUNT(*)::int AS n FROM reportes_baches WHERE analisis_estado IN ('pendiente', 'analizando')")
  return n
}

// 1 = es el que se está analizando o el próximo. null si ya no está en la cola.
async function posicionEnCola(id) {
  const fila = await db.uno(`
    SELECT COUNT(*)::int AS n FROM reportes_baches
    WHERE analisis_estado IN ('pendiente', 'analizando') AND id <= $1
      AND EXISTS (SELECT 1 FROM reportes_baches WHERE id = $1 AND analisis_estado IN ('pendiente', 'analizando'))
  `, [id])
  return fila.n || null
}

async function marcarAnalizando(id) {
  await db.query("UPDATE reportes_baches SET analisis_estado = 'analizando' WHERE id = $1", [id])
}

function guardarAnalisis(id, analisis) {
  return db.uno(`
    UPDATE reportes_baches
    SET analisis_estado = 'listo', ${CAMPOS_ANALISIS.map((campo, i) => `${campo} = $${i + 2}`).join(", ")}
    WHERE id = $1
    RETURNING *
  `, [id, ...CAMPOS_ANALISIS.map((campo) => analisis[campo] ?? null)])
}

async function rechazarAnalisis(id) {
  await db.query("UPDATE reportes_baches SET analisis_estado = 'rechazado' WHERE id = $1", [id])
}

// Vuelve a la cola: si `contarIntento`, suma un intento fallido y, al llegar
// al máximo, lo da por perdido.
async function devolverACola(id, { contarIntento, maximo }) {
  if (!contarIntento) {
    await db.query("UPDATE reportes_baches SET analisis_estado = 'pendiente' WHERE id = $1", [id])
    return "pendiente"
  }
  const fila = await db.uno(`
    UPDATE reportes_baches
    SET analisis_intentos = analisis_intentos + 1,
        analisis_estado = CASE WHEN analisis_intentos + 1 >= $2 THEN 'error' ELSE 'pendiente' END
    WHERE id = $1
    RETURNING analisis_estado
  `, [id, maximo])
  // El reporte ya no existe (por ejemplo, su autor borró la cuenta).
  return fila?.analisis_estado ?? null
}

// Al arrancar: lo que quedó "analizando" se cortó con el servidor; vuelve a la cola.
async function reiniciarInterrumpidos() {
  const { rowCount } = await db.query("UPDATE reportes_baches SET analisis_estado = 'pendiente' WHERE analisis_estado = 'analizando'")
  return rowCount
}

function yaImportadoDePages(origenId) {
  return db.uno("SELECT 1 FROM reportes_baches WHERE origen_pages_id = $1", [origenId]).then(Boolean)
}

module.exports = {
  versionDatos,
  siguienteEnCola,
  contarEnCola,
  posicionEnCola,
  marcarAnalizando,
  guardarAnalisis,
  rechazarAnalisis,
  devolverACola,
  reiniciarInterrumpidos,
  yaImportadoDePages,
  crear,
  buscarPorId,
  listarPorUsuario,
  listarTodos,
  listarPublicos,
  marcarReparado,
  votar,
  votosAbiertos,
  resumenVotos,
  VOTOS_NECESARIOS,
  reclamar,
  liberar,
}
