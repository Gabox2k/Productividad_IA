// Promueve una cuenta ya registrada al rol 'admin'. No hay ninguna ruta HTTP
// que haga esto: es intencional, para que nadie se autoasigne el rol desde
// la web. Uso: node scripts/crear-admin.js correo@ejemplo.com

require("dotenv").config({ path: require("path").join(__dirname, "../.env"), quiet: true })
const usuariosRepo = require("../db/usuariosRepo")

// Devuelve el código de salida del script.
async function crearAdmin(email, registrar = console) {
  if (!email) {
    registrar.error("Uso: node scripts/crear-admin.js <email>")
    return 1
  }
  const usuario = await usuariosRepo.buscarPorEmail(email)
  if (!usuario) {
    registrar.error(`No existe ninguna cuenta con el email "${email}". El usuario debe registrarse primero.`)
    return 1
  }
  await usuariosRepo.promoverAdmin(email)
  registrar.log(`Listo: "${email}" ahora es admin.`)
  if (usuario.rol !== "admin") {
    registrar.log("Las sesiones anteriores se invalidaron. Volvé a iniciar sesión con el nuevo rol.")
  }
  return 0
}

if (require.main === module) {
  crearAdmin(process.argv[2])
    .then((codigo) => { process.exitCode = codigo })
    .catch((err) => {
      console.error("No se pudo promover la cuenta:", err.message)
      process.exitCode = 1
    })
    .finally(() => require("../db/database").cerrar())
}

module.exports = { crearAdmin }
