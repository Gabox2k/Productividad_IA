const Database = require("better-sqlite3")
const fs = require("fs")
const path = require("path")

const { DATA_DIR } = require("../config/rutas")
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
}

const db = new Database(path.join(DATA_DIR, "app.db"))
db.pragma("journal_mode = WAL")
db.pragma("foreign_keys = ON")

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    rol           TEXT NOT NULL DEFAULT 'usuario' CHECK (rol IN ('usuario','trabajador','admin')),
    creado_en     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS reportes_baches (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id            INTEGER NOT NULL REFERENCES usuarios(id),
    archivo_path          TEXT NOT NULL,
    archivo_tipo          TEXT NOT NULL,
    direccion             TEXT NOT NULL,
    latitud               REAL NOT NULL,
    longitud              REAL NOT NULL,
    nivel_peligro         INTEGER,
    categoria             TEXT,
    dimension_estimada    TEXT,
    profundidad_estimada  TEXT,
    ubicacion_en_via      TEXT,
    descripcion           TEXT,
    comentario_incidente  TEXT,
    riesgos               TEXT,
    recomendacion         TEXT,
    estado                TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','reparado')),
    creado_en             TEXT NOT NULL DEFAULT (datetime('now')),
    reparado_en           TEXT,
    reparado_por          INTEGER REFERENCES usuarios(id),
    reparacion_foto_path  TEXT,
    reparacion_materiales TEXT,
    reparacion_confirmada INTEGER NOT NULL DEFAULT 0 CHECK (reparacion_confirmada IN (0, 1))
  );

  CREATE INDEX IF NOT EXISTS idx_reportes_usuario ON reportes_baches(usuario_id);
  CREATE INDEX IF NOT EXISTS idx_reportes_estado  ON reportes_baches(estado);
`)

// Migración: las bases de datos creadas antes del rol "trabajador" tienen la
// tabla usuarios con un CHECK que solo permite 'usuario'/'admin'. SQLite no
// permite alterar un CHECK existente, así que hay que recrear la tabla.
const esquemaUsuarios = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usuarios'").get()
if (esquemaUsuarios && !esquemaUsuarios.sql.includes("trabajador")) {
  db.pragma("foreign_keys = OFF")
  db.exec(`
    CREATE TABLE usuarios_nueva (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre        TEXT NOT NULL,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      rol           TEXT NOT NULL DEFAULT 'usuario' CHECK (rol IN ('usuario','trabajador','admin')),
      creado_en     TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO usuarios_nueva SELECT * FROM usuarios;
    DROP TABLE usuarios;
    ALTER TABLE usuarios_nueva RENAME TO usuarios;
  `)
  db.pragma("foreign_keys = ON")
}

// Un cambio de rol invalida en la misma transacción las sesiones anteriores,
// tanto desde la web como desde el script de promoción.
if (!db.prepare("PRAGMA table_info(usuarios)").all().some(c => c.name === "version_sesion")) {
  db.exec("ALTER TABLE usuarios ADD COLUMN version_sesion INTEGER NOT NULL DEFAULT 0")
}
db.exec(`
  CREATE TRIGGER IF NOT EXISTS invalidar_sesiones_al_cambiar_rol
  AFTER UPDATE OF rol ON usuarios
  WHEN NEW.rol <> OLD.rol
  BEGIN
    UPDATE usuarios SET version_sesion = OLD.version_sesion + 1 WHERE id = NEW.id;
  END;
`)

const columnasReportes = db.prepare("PRAGMA table_info(reportes_baches)").all().map((c) => c.name)
if (!columnasReportes.includes("comentario_incidente")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN comentario_incidente TEXT")
}

// Migración: reclamo temporal de "en progreso" para el modo seguimiento del
// trabajador (evita que dos trabajadores apunten al mismo bache a la vez).
if (!columnasReportes.includes("en_progreso_por")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN en_progreso_por INTEGER")
}
if (!columnasReportes.includes("en_progreso_hasta")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN en_progreso_hasta TEXT")
}

// Migración: constancia de la reparación (quién la hizo, foto del bache ya
// reparado y qué materiales usó). Obligatoria para el trabajador desde el
// modo seguimiento; nulleable porque los reportes reparados antes de esta
// versión no la tienen.
if (!columnasReportes.includes("reparado_por")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN reparado_por INTEGER REFERENCES usuarios(id)")
}
if (!columnasReportes.includes("reparacion_foto_path")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN reparacion_foto_path TEXT")
}
if (!columnasReportes.includes("reparacion_materiales")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN reparacion_materiales TEXT")
}
if (!columnasReportes.includes("reparacion_confirmada")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN reparacion_confirmada INTEGER NOT NULL DEFAULT 0 CHECK (reparacion_confirmada IN (0, 1))")
}

// Migración: reportes copiados desde el buzón de GitHub Pages. El índice único
// evita importar dos veces el mismo reporte si se corta la conexión al borrarlo.
if (!columnasReportes.includes("origen_pages_id")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN origen_pages_id TEXT")
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_reportes_origen_pages ON reportes_baches(origen_pages_id) WHERE origen_pages_id IS NOT NULL")

// Migración: confirmación de reparaciones por votos de varios vecinos. Cada
// vez que el personal marca un bache como reparado se abre una "ronda" nueva
// de votación; cada cuenta vota una sola vez por ronda.
if (!columnasReportes.includes("reparacion_ronda")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN reparacion_ronda INTEGER NOT NULL DEFAULT 0")
}
db.exec(`
  CREATE TABLE IF NOT EXISTS votos_reparacion (
    reporte_id  INTEGER NOT NULL REFERENCES reportes_baches(id) ON DELETE CASCADE,
    ronda       INTEGER NOT NULL,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
    voto        TEXT NOT NULL CHECK (voto IN ('reparado', 'roto')),
    creado_en   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (reporte_id, ronda, usuario_id)
  );
`)

// Migración: cola de análisis. El reporte se guarda apenas llega y la IA lo
// analiza después, de a uno. Los reportes anteriores ya estaban analizados.
//   pendiente → en la cola · analizando → la IA lo está mirando
//   listo → analizado, visible en los mapas · rechazado → no es un bache
//   error → no se pudo analizar después de varios intentos
if (!columnasReportes.includes("analisis_estado")) {
  db.exec(`ALTER TABLE reportes_baches ADD COLUMN analisis_estado TEXT NOT NULL DEFAULT 'listo'
    CHECK (analisis_estado IN ('pendiente', 'analizando', 'listo', 'rechazado', 'error'))`)
}
if (!columnasReportes.includes("analisis_intentos")) {
  db.exec("ALTER TABLE reportes_baches ADD COLUMN analisis_intentos INTEGER NOT NULL DEFAULT 0")
}
db.exec("CREATE INDEX IF NOT EXISTS idx_reportes_analisis ON reportes_baches(analisis_estado)")

module.exports = db
