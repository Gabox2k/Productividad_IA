const db = require("./database")

// Cuánto dura un reclamo de "en progreso" sin renovarse antes de liberarse
// solo. Da margen de sobra frente al intervalo de renovación del frontend
// (~20s) para tolerar cortes de red breves sin perder el bache.
const TTL_RECLAMO_SEGUNDOS = 60

function crear(reporte) {
  const stmt = db.prepare(`
    INSERT INTO reportes_baches (
      usuario_id, archivo_path, archivo_tipo, direccion, latitud, longitud,
      nivel_peligro, categoria, dimension_estimada, profundidad_estimada,
      ubicacion_en_via, descripcion, riesgos, recomendacion, comentario_incidente
    ) VALUES (
      @usuario_id, @archivo_path, @archivo_tipo, @direccion, @latitud, @longitud,
      @nivel_peligro, @categoria, @dimension_estimada, @profundidad_estimada,
      @ubicacion_en_via, @descripcion, @riesgos, @recomendacion, @comentario_incidente
    )
  `)
  const info = stmt.run({ comentario_incidente: null, ...reporte })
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
      ORDER BY r.creado_en DESC
    `)
    .all()
}

// Para el mapa en vivo de cualquier usuario autenticado: mismos reportes,
// pero sin datos del vecino que los cargó (nombre/email quedan solo para
// la vista de administración).
function listarPublicos() {
  return db.prepare("SELECT * FROM reportes_baches ORDER BY creado_en DESC").all()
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

  db.prepare(`
    UPDATE reportes_baches
    SET estado = 'reparado',
        reparado_en = datetime('now'),
        reparado_por = @reparado_por,
        reparacion_foto_path = @foto_path,
        reparacion_materiales = @materiales,
        en_progreso_por = NULL,
        en_progreso_hasta = NULL
    WHERE id = @id
  `).run({
    id,
    reparado_por: conservar ? actual.reparado_por : usuario_id,
    foto_path: conservar ? actual.reparacion_foto_path : foto_path,
    materiales: conservar ? actual.reparacion_materiales : materiales,
  })

  return buscarPorId(id)
}

function confirmarReparacion(id) {
  return db.prepare(`
    UPDATE reportes_baches SET reparacion_confirmada = 1
    WHERE id = ? AND estado = 'reparado' AND reparacion_confirmada = 0
    RETURNING id, estado, reparacion_confirmada
  `).get(id)
}

function rechazarReparacion(id) {
  return db.prepare(`
    UPDATE reportes_baches SET estado = 'pendiente', reparado_en = NULL
    WHERE id = ? AND estado = 'reparado' AND reparacion_confirmada = 0
    RETURNING id, estado, reparacion_confirmada
  `).get(id)
}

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

module.exports = {
  crear,
  buscarPorId,
  listarPorUsuario,
  listarTodos,
  listarPublicos,
  marcarReparado,
  confirmarReparacion,
  rechazarReparacion,
  reclamar,
  liberar,
}
