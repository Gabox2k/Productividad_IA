const db = require("./database")

// Cuánto dura un reclamo de "en progreso" sin renovarse antes de liberarse
// solo. Da margen de sobra frente al intervalo de renovación del frontend
// (~20s) para tolerar cortes de red breves sin perder el bache.
const TTL_RECLAMO_SEGUNDOS = 60

// Cuántos vecinos distintos tienen que coincidir para cerrar la consulta de
// una reparación ("está reparado") o para reabrir el bache ("sigue roto").
// Así una sola cuenta no puede cambiar el estado para todos.
const VOTOS_NECESARIOS = Math.max(1, Number.parseInt(process.env.VOTOS_CONFIRMACION, 10) || 3)

// Cambia cada vez que se escribe algo en la base (cualquier tabla): sirve para
// saber, sin volver a consultar, si un listado puede haber cambiado.
// `total_changes()` cuenta las filas modificadas por esta conexión, que es la
// única que usa el servidor.
const ARRANQUE = Date.now().toString(36)
function versionDatos() {
  return `${ARRANQUE}-${db.prepare("SELECT total_changes() AS n").get().n}`
}

function crear(reporte) {
  const stmt = db.prepare(`
    INSERT INTO reportes_baches (
      usuario_id, archivo_path, archivo_tipo, direccion, latitud, longitud,
      nivel_peligro, categoria, dimension_estimada, profundidad_estimada,
      ubicacion_en_via, descripcion, riesgos, recomendacion, comentario_incidente, analisis_estado
    ) VALUES (
      @usuario_id, @archivo_path, @archivo_tipo, @direccion, @latitud, @longitud,
      @nivel_peligro, @categoria, @dimension_estimada, @profundidad_estimada,
      @ubicacion_en_via, @descripcion, @riesgos, @recomendacion, @comentario_incidente, @analisis_estado
    )
  `)
  const info = stmt.run({
    comentario_incidente: null, analisis_estado: "listo",
    nivel_peligro: null, categoria: null, dimension_estimada: null, profundidad_estimada: null,
    ubicacion_en_via: null, descripcion: null, riesgos: null, recomendacion: null,
    ...reporte,
  })
  return buscarPorId(info.lastInsertRowid)
}

function buscarPorId(id) {
  return db.prepare("SELECT * FROM reportes_baches WHERE id = ?").get(id)
}

function listarPorUsuario(usuario_id) {
  return db
    .prepare("SELECT * FROM reportes_baches WHERE usuario_id = ? ORDER BY creado_en DESC")
    .all(usuario_id)
}

function listarTodos() {
  return db
    .prepare(`
      SELECT r.*, u.nombre AS usuario_nombre, u.email AS usuario_email,
             t.nombre AS reparado_por_nombre
      FROM reportes_baches r
      JOIN usuarios u ON u.id = r.usuario_id
      LEFT JOIN usuarios t ON t.id = r.reparado_por
      WHERE r.analisis_estado = 'listo'
      ORDER BY r.creado_en DESC
    `)
    .all()
}

// Para el mapa en vivo de cualquier usuario autenticado: mismos reportes,
// pero sin datos del vecino que los cargó (nombre/email quedan solo para
// la vista de administración).
function listarPublicos() {
  return db.prepare("SELECT * FROM reportes_baches WHERE analisis_estado = 'listo' ORDER BY creado_en DESC").all()
}

// Marca el bache como reparado y guarda la constancia de la reparación (foto
// del bache reparado, materiales usados y quién la cargó). Además libera el
// reclamo de "en progreso": el bache ya no está en la cola de nadie.
function marcarReparado(id, { usuario_id = null, foto_path = null, materiales = null } = {}) {
  const actual = buscarPorId(id)
  if (!actual) return null

  // La constancia y su autor viajan juntos. Si este marcado no trae evidencia
  // (el de un clic del admin, que no la tiene como obligatoria) y ya había
  // una cargada, se conserva entera: de lo contrario el admin borraría el
  // trabajo del trabajador o quedaría figurando como quien lo hizo.
  const conservar = !foto_path && !materiales && (actual.reparacion_foto_path || actual.reparacion_materiales)
  // Una reparación nueva abre una votación nueva; volver a marcar uno que ya
  // figuraba como reparado no borra los votos que ya tenía.
  const rondaNueva = actual.estado !== "reparado"

  db.prepare(`
    UPDATE reportes_baches
    SET estado = 'reparado',
        reparacion_ronda = reparacion_ronda + @ronda_nueva,
        reparacion_confirmada = CASE WHEN @ronda_nueva = 1 THEN 0 ELSE reparacion_confirmada END,
        reparado_en = datetime('now'),
        reparado_por = @reparado_por,
        reparacion_foto_path = @foto_path,
        reparacion_materiales = @materiales,
        en_progreso_por = NULL,
        en_progreso_hasta = NULL
    WHERE id = @id
  `).run({
    id,
    ronda_nueva: rondaNueva ? 1 : 0,
    reparado_por: conservar ? actual.reparado_por : usuario_id,
    foto_path: conservar ? actual.reparacion_foto_path : foto_path,
    materiales: conservar ? actual.reparacion_materiales : materiales,
  })

  return buscarPorId(id)
}

// Votos de la ronda actual de cada reparación que espera confirmación, y el
// voto de `usuario_id` si ya votó. Devuelve un Map por id de reporte.
function votosAbiertos(usuario_id) {
  const filas = db.prepare(`
    SELECT v.reporte_id,
           SUM(v.voto = 'reparado') AS votos_reparado,
           SUM(v.voto = 'roto') AS votos_roto,
           MAX(CASE WHEN v.usuario_id = ? THEN v.voto END) AS mi_voto
    FROM votos_reparacion v
    JOIN reportes_baches r ON r.id = v.reporte_id AND v.ronda = r.reparacion_ronda
    WHERE r.estado = 'reparado' AND r.reparacion_confirmada = 0
    GROUP BY v.reporte_id
  `).all(usuario_id)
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
const votar = db.transaction((id, usuario_id, voto) => {
  const reporte = buscarPorId(id)
  if (!reporte) return { error: "no-encontrado" }
  if (reporte.estado !== "reparado" || reporte.reparacion_confirmada) return { error: "cerrada" }
  if (reporte.reparado_por === usuario_id) return { error: "propia" }

  const insertado = db.prepare(`
    INSERT OR IGNORE INTO votos_reparacion (reporte_id, ronda, usuario_id, voto) VALUES (?, ?, ?, ?)
  `).run(reporte.id, reporte.reparacion_ronda, usuario_id, voto)
  if (insertado.changes === 0) return { error: "ya-voto" }

  const votos = votosAbiertos(usuario_id).get(reporte.id)
  if (votos.votos_reparado >= VOTOS_NECESARIOS) {
    db.prepare("UPDATE reportes_baches SET reparacion_confirmada = 1 WHERE id = ?").run(reporte.id)
  } else if (votos.votos_roto >= VOTOS_NECESARIOS) {
    db.prepare("UPDATE reportes_baches SET estado = 'pendiente', reparado_en = NULL WHERE id = ?").run(reporte.id)
  }

  const actualizado = buscarPorId(reporte.id)
  return {
    reporte: {
      id: actualizado.id,
      estado: actualizado.estado,
      reparacion_confirmada: actualizado.reparacion_confirmada,
      ...resumenVotos(votos),
    },
  }
})

// Reclama (o renueva) un bache pendiente para un trabajador del modo
// seguimiento. Solo tiene efecto si nadie más lo tiene reclamado con un
// reclamo vigente (o si el reclamo vigente es del mismo trabajador). Devuelve
// null si otro trabajador ya lo está atendiendo.
function reclamar(id, usuario_id) {
  const info = db
    .prepare(`
      UPDATE reportes_baches
      SET en_progreso_por = @usuario_id, en_progreso_hasta = datetime('now', @ttl)
      WHERE id = @id
        AND estado = 'pendiente'
        AND analisis_estado = 'listo'
        AND (en_progreso_por IS NULL OR en_progreso_por = @usuario_id OR en_progreso_hasta <= datetime('now'))
    `)
    .run({ id, usuario_id, ttl: `+${TTL_RECLAMO_SEGUNDOS} seconds` })
  if (info.changes === 0) return null
  return buscarPorId(id)
}

// Libera un reclamo antes de que expire (el trabajador cambió de objetivo o
// cerró el modo seguimiento). Solo el trabajador que lo tiene puede liberarlo.
function liberar(id, usuario_id) {
  const info = db
    .prepare("UPDATE reportes_baches SET en_progreso_por = NULL, en_progreso_hasta = NULL WHERE id = ? AND en_progreso_por = ?")
    .run(id, usuario_id)
  return info.changes > 0
}

// --- Cola de análisis ---------------------------------------------------

const CAMPOS_ANALISIS = [
  "nivel_peligro", "categoria", "dimension_estimada", "profundidad_estimada",
  "ubicacion_en_via", "descripcion", "riesgos", "recomendacion",
]

// El más antiguo que espera análisis (la cola atiende por orden de llegada).
function siguienteEnCola() {
  return db.prepare("SELECT * FROM reportes_baches WHERE analisis_estado = 'pendiente' ORDER BY id LIMIT 1").get()
}

function contarEnCola() {
  return db.prepare("SELECT COUNT(*) AS n FROM reportes_baches WHERE analisis_estado IN ('pendiente', 'analizando')").get().n
}

// 1 = es el que se está analizando o el próximo. null si ya no está en la cola.
function posicionEnCola(id) {
  const reporte = db.prepare("SELECT analisis_estado FROM reportes_baches WHERE id = ?").get(id)
  if (!reporte || !["pendiente", "analizando"].includes(reporte.analisis_estado)) return null
  return db.prepare(`
    SELECT COUNT(*) AS n FROM reportes_baches
    WHERE analisis_estado IN ('pendiente', 'analizando') AND id <= ?
  `).get(id).n
}

function marcarAnalizando(id) {
  db.prepare("UPDATE reportes_baches SET analisis_estado = 'analizando' WHERE id = ?").run(id)
}

function guardarAnalisis(id, analisis) {
  const valores = Object.fromEntries(CAMPOS_ANALISIS.map((campo) => [campo, analisis[campo] ?? null]))
  db.prepare(`
    UPDATE reportes_baches
    SET analisis_estado = 'listo', ${CAMPOS_ANALISIS.map((c) => `${c} = @${c}`).join(", ")}
    WHERE id = @id
  `).run({ id, ...valores })
  return buscarPorId(id)
}

function rechazarAnalisis(id) {
  db.prepare("UPDATE reportes_baches SET analisis_estado = 'rechazado' WHERE id = ?").run(id)
}

// Vuelve a la cola: si `contarIntento`, suma un intento fallido y, al llegar
// al máximo, lo da por perdido.
function devolverACola(id, { contarIntento, maximo }) {
  if (!contarIntento) {
    db.prepare("UPDATE reportes_baches SET analisis_estado = 'pendiente' WHERE id = ?").run(id)
    return "pendiente"
  }
  const fila = db.prepare(`
    UPDATE reportes_baches SET analisis_intentos = analisis_intentos + 1 WHERE id = ? RETURNING analisis_intentos
  `).get(id)
  // El reporte ya no existe (por ejemplo, su autor borró la cuenta).
  if (!fila) return null
  const { analisis_intentos } = fila
  const estado = analisis_intentos >= maximo ? "error" : "pendiente"
  db.prepare("UPDATE reportes_baches SET analisis_estado = ? WHERE id = ?").run(estado, id)
  return estado
}

// Al arrancar: lo que quedó "analizando" se cortó con el servidor; vuelve a la cola.
function reiniciarInterrumpidos() {
  return db.prepare("UPDATE reportes_baches SET analisis_estado = 'pendiente' WHERE analisis_estado = 'analizando'").run().changes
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
