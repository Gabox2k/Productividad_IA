const Database = require("better-sqlite3")
const fs = require("fs")
const path = require("path")

const DATA_DIR = path.resolve(__dirname, "../data")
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

// Migración: reclamo temporal de "en progreso" para el modo seguimiento del
// trabajador (evita que dos trabajadores apunten al mismo bache a la vez).
// Son columnas nuevas y nulleables, no hace falta recrear la tabla.
const columnasReportes = db.prepare("PRAGMA table_info(reportes_baches)").all().map((c) => c.name)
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

module.exports = db
