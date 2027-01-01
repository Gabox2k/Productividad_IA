const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { DatabaseSync } = require("node:sqlite")

process.env.DATABASE_URL = "pglite:memoria"

// Una base SQLite como la que dejó la versión anterior, con fechas en texto UTC.
function baseSqliteVieja(archivo) {
  const sqlite = new DatabaseSync(archivo)
  sqlite.exec(`
    CREATE TABLE usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'usuario', creado_en TEXT NOT NULL DEFAULT (datetime('now')),
      version_sesion INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE reportes_baches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, archivo_path TEXT NOT NULL, archivo_tipo TEXT NOT NULL,
      direccion TEXT NOT NULL, latitud REAL NOT NULL, longitud REAL NOT NULL, nivel_peligro INTEGER, categoria TEXT,
      dimension_estimada TEXT, profundidad_estimada TEXT, ubicacion_en_via TEXT, descripcion TEXT, comentario_incidente TEXT,
      riesgos TEXT, recomendacion TEXT, estado TEXT NOT NULL DEFAULT 'pendiente', creado_en TEXT NOT NULL DEFAULT (datetime('now')),
      reparado_en TEXT, reparado_por INTEGER, reparacion_foto_path TEXT, reparacion_materiales TEXT,
      reparacion_confirmada INTEGER NOT NULL DEFAULT 0, en_progreso_por INTEGER, en_progreso_hasta TEXT, origen_pages_id TEXT,
      reparacion_ronda INTEGER NOT NULL DEFAULT 0, analisis_estado TEXT NOT NULL DEFAULT 'listo', analisis_intentos INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE votos_reparacion (
      reporte_id INTEGER NOT NULL, ronda INTEGER NOT NULL, usuario_id INTEGER NOT NULL, voto TEXT NOT NULL,
      creado_en TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (reporte_id, ronda, usuario_id)
    );
    INSERT INTO usuarios (id, nombre, email, password_hash, rol, creado_en, version_sesion) VALUES
      (1, 'Administración', 'admin@example.test', 'hash-a', 'admin', '2026-11-02 13:00:00', 2),
      (3, 'Ana', 'ana@example.test', 'hash-b', 'usuario', '2026-11-03 09:30:00', 0),
      (4, 'Beto', 'beto@example.test', 'hash-c', 'trabajador', '2026-11-04 10:00:00', 1);
    INSERT INTO reportes_baches (id, usuario_id, archivo_path, archivo_tipo, direccion, latitud, longitud, nivel_peligro, categoria,
        estado, creado_en, reparado_en, reparado_por, reparacion_foto_path, reparacion_materiales, reparacion_ronda, analisis_estado) VALUES
      (5, 3, 'aaaaaaaa-1111-4111-8111-111111111111.jpg', 'imagen', 'Calle Palma', -25.2801, -57.6312, 7, 'ALTO',
        'reparado', '2026-12-01 14:05:00', '2026-12-02 18:00:00', 4, 'bbbbbbbb-2222-4222-8222-222222222222.jpg', 'Asfalto en frío', 1, 'listo'),
      (8, 3, 'cccccccc-3333-4333-8333-333333333333.jpg', 'imagen', 'Calle Perú', -25.29, -57.64, NULL, NULL,
        'pendiente', '2026-12-05 08:00:00', NULL, NULL, NULL, NULL, 0, 'rechazado');
    INSERT INTO votos_reparacion (reporte_id, ronda, usuario_id, voto, creado_en) VALUES (5, 1, 3, 'reparado', '2026-12-03 07:00:00');
  `)
  sqlite.close()
}

test("la migración pasa la base SQLite y sus fotos a PostgreSQL sin perder nada", async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-migracion-"))
  const backend = path.resolve(__dirname, "..")
  const codigo = path.join(raiz, "codigo")
  const anteriores = { UPLOADS_DIR: process.env.UPLOADS_DIR, R2_BUCKET: process.env.R2_BUCKET }
  let db
  t.after(async () => {
    await db?.cerrar()
    for (const [clave, valor] of Object.entries(anteriores)) {
      if (valor === undefined) delete process.env[clave]
      else process.env[clave] = valor
    }
    fs.rmSync(raiz, { recursive: true, force: true })
  })
  for (const archivo of [
    "config/rutas.js", "db/database.js", "db/importar.js", "db/reportesRepo.js", "services/almacen.js",
    "middleware/seguridad.js", "scripts/migrar-desde-sqlite.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(codigo, archivo)), { recursive: true })
    fs.copyFileSync(path.join(backend, archivo), path.join(codigo, archivo))
  }
  fs.symlinkSync(path.join(backend, "node_modules"), path.join(codigo, "node_modules"), "junction")

  const base = path.join(raiz, "app.db")
  baseSqliteVieja(base)
  const fotosViejas = path.join(raiz, "uploads_viejos")
  fs.mkdirSync(fotosViejas)
  fs.writeFileSync(path.join(fotosViejas, "aaaaaaaa-1111-4111-8111-111111111111.jpg"), "foto del bache")
  fs.writeFileSync(path.join(fotosViejas, "bbbbbbbb-2222-4222-8222-222222222222.jpg"), "foto de la reparación")
  // El destino de las fotos es el almacén del servidor (acá, otra carpeta).
  delete process.env.R2_BUCKET
  process.env.UPLOADS_DIR = path.join(raiz, "uploads_nuevos")

  db = require(path.join(codigo, "db/database.js"))
  const { migrar } = require(path.join(codigo, "scripts/migrar-desde-sqlite.js"))
  const mensajes = []
  const registrar = { log: (m) => mensajes.push(m), warn: (m) => mensajes.push(m) }
  // migrar() cierra la base al terminar; para revisar el resultado se evita.
  const cerrar = db.cerrar
  db.cerrar = async () => {}

  // La prueba no escribe nada.
  assert.equal(await migrar({ base, fotos: fotosViejas, probar: true, registrar }), 0)
  assert.equal((await db.uno("SELECT COUNT(*)::int AS n FROM usuarios")).n, 0)
  assert.ok(!fs.existsSync(process.env.UPLOADS_DIR))

  assert.equal(await migrar({ base, fotos: fotosViejas, probar: false, registrar }), 0)
  db.cerrar = cerrar

  const usuarios = await db.todos("SELECT id, email, rol, version_sesion, creado_en FROM usuarios ORDER BY id")
  assert.deepEqual(usuarios.map((u) => [u.id, u.email, u.rol, u.version_sesion]), [
    [1, "admin@example.test", "admin", 2], [3, "ana@example.test", "usuario", 0], [4, "beto@example.test", "trabajador", 1],
  ])
  // Las fechas de SQLite estaban en UTC y así quedan.
  assert.equal(usuarios[0].creado_en.toISOString(), "2026-11-02T13:00:00.000Z")

  const reporte = await db.uno("SELECT * FROM reportes_baches WHERE id = 5")
  assert.equal(reporte.latitud, -25.2801)
  assert.equal(reporte.reparado_en.toISOString(), "2026-12-02T18:00:00.000Z")
  assert.equal(reporte.reparado_por, 4)
  assert.equal(reporte.reparacion_materiales, "Asfalto en frío")
  const repo = require(path.join(codigo, "db/reportesRepo.js"))
  const votos = (await repo.votosAbiertos(3)).get(5)
  assert.deepEqual({ ...votos }, { reporte_id: 5, votos_reparado: 1, votos_roto: 0, mi_voto: "reparado" })

  // Las fotos de los reportes se copiaron; la del rechazado no existía y no se busca.
  assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR).sort(), [
    "aaaaaaaa-1111-4111-8111-111111111111.jpg", "bbbbbbbb-2222-4222-8222-222222222222.jpg",
  ])
  assert.ok(!mensajes.some((m) => /Atención/.test(m)), mensajes.join("\n"))

  // Los id nuevos siguen después de los migrados.
  const nuevo = await repo.crear({ usuario_id: 3, archivo_path: "x.jpg", archivo_tipo: "imagen", direccion: "Calle", latitud: 0, longitud: 0 })
  assert.equal(nuevo.id, 9)

  // Una segunda migración no pisa lo que ya hay.
  db.cerrar = async () => {}
  await assert.rejects(migrar({ base, fotos: fotosViejas, probar: false, registrar }), /ya tiene datos/)
  db.cerrar = cerrar
})
