import type { ReactNode } from "react"
import { Link, useNavigate } from "react-router-dom"
import { esDemo } from "../services/demo"

// Quién responde por los datos. Se completa al compilar con
// VITE_PRIVACIDAD_RESPONSABLE y VITE_PRIVACIDAD_CONTACTO (ver README).
const RESPONSABLE = import.meta.env.VITE_PRIVACIDAD_RESPONSABLE?.trim() || ""
const CONTACTO = import.meta.env.VITE_PRIVACIDAD_CONTACTO?.trim() || ""
const ACTUALIZADA = "1 de enero de 2027"

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-lg font-semibold text-neutral-900">{titulo}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-neutral-700">{children}</div>
    </section>
  )
}

function Contacto() {
  if (!CONTACTO) return <strong>(contacto pendiente de publicar)</strong>
  const esEmail = /^[^\s@]+@[^\s@]+$/.test(CONTACTO)
  return esEmail ? (
    <a href={`mailto:${CONTACTO}`} className="font-semibold text-neutral-900 underline">{CONTACTO}</a>
  ) : (
    <strong>{CONTACTO}</strong>
  )
}

export function Privacidad() {
  const navigate = useNavigate()

  return (
    <div className="min-h-screen bg-[#faf7f2] px-4 py-8">
      <article className="mx-auto max-w-2xl rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm sm:p-10">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/login"))}
          className="mb-6 text-sm font-medium text-neutral-500 hover:text-neutral-900"
        >
          ← Volver
        </button>

        <h1 className="text-2xl font-bold text-neutral-900">Política de privacidad</h1>
        <p className="mt-1 text-sm text-neutral-500">Última actualización: {ACTUALIZADA}</p>

        <p className="mt-6 text-sm leading-relaxed text-neutral-700">
          Analizador de Baches sirve para que los vecinos reporten baches con una foto y su ubicación, y para que el
          personal encargado los repare. Acá explicamos qué datos guardamos, para qué y qué podés hacer con ellos.
        </p>

        {esDemo && (
          <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
            Estás en la <strong>versión de demostración</strong>. Tu cuenta y tus reportes se guardan solo en este
            navegador. Si enviás una foto para analizar, mirá el apartado «Versión de demostración» más abajo.
          </p>
        )}

        <Seccion titulo="Quién es responsable">
          <p>
            Responsable de los datos: <strong>{RESPONSABLE || "(responsable pendiente de publicar)"}</strong>.
            Contacto para consultas y pedidos sobre tus datos: <Contacto />.
          </p>
        </Seccion>

        <Seccion titulo="Qué datos guardamos">
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>Tu cuenta:</strong> nombre, email y contraseña. La contraseña se guarda cifrada (con un hash), así que nadie puede leerla, ni siquiera quien administra el sistema.</li>
            <li><strong>Tus reportes:</strong> la foto o el video del bache, la ubicación (coordenadas y dirección), el comentario si escribís uno, la fecha y el resultado del análisis.</li>
            <li><strong>Tus votos</strong> cuando confirmás o rechazás que un bache fue reparado.</li>
            <li><strong>Datos del trabajo de reparación</strong> si sos parte del personal: la foto del bache reparado, los materiales usados y quién lo reparó.</li>
          </ul>
          <p>
            Antes de guardar una foto o un video les quitamos los metadatos del archivo (por ejemplo, la ubicación GPS
            que agrega el celular, el modelo del equipo y la fecha). La ubicación del bache se guarda aparte, solo la
            que confirmás en el formulario.
          </p>
          <p>
            No usamos cookies de publicidad ni herramientas de seguimiento. Tu sesión se guarda en el almacenamiento del
            navegador hasta que cerrás sesión. Usamos tu dirección IP solo en el momento, para limitar intentos repetidos
            de inicio de sesión o de envío; no la guardamos en la base de datos.
          </p>
        </Seccion>

        <Seccion titulo="Para qué los usamos">
          <ul className="list-disc space-y-1 pl-5">
            <li>Para que puedas entrar a tu cuenta y ver el estado de tus reportes.</li>
            <li>Para analizar la foto y estimar qué tan peligroso es el bache.</li>
            <li>Para mostrar los baches en el mapa, avisar cuando hay uno cerca y organizar las reparaciones.</li>
            <li>Para evitar abusos, como cuentas falsas o envíos masivos.</li>
          </ul>
          <p>No vendemos tus datos ni los usamos para publicidad.</p>
        </Seccion>

        <Seccion titulo="Quién puede ver qué">
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>Otros usuarios de la app</strong> ven en el mapa la foto, la ubicación y el análisis de los baches, pero <strong>no</strong> tu nombre, tu email ni tu comentario.</li>
            <li><strong>El personal encargado de las reparaciones y los administradores</strong> ven además tu nombre, tu email y tu comentario, para poder consultarte si hace falta.</li>
            <li>Si la foto no muestra un bache, el reporte no se publica y la foto se borra.</li>
          </ul>
        </Seccion>

        <Seccion titulo="Servicios de terceros">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>OpenStreetMap:</strong> para convertir las coordenadas en una dirección, el servidor envía solo
              las coordenadas al servicio Nominatim de OpenStreetMap, sin datos tuyos. Además, tu navegador descarga
              las imágenes del mapa de los servidores de OpenStreetMap, que reciben tu dirección IP como cualquier
              sitio web que visitás.
            </li>
            <li>
              <strong>Análisis de las fotos:</strong> en la app principal, la inteligencia artificial que analiza las
              fotos funciona en nuestro propio servidor; las fotos no se envían a otras empresas para analizarlas.
            </li>
            <li>
              <strong>Almacenamiento de las fotos:</strong> las fotos y los videos de los reportes se guardan en
              Cloudflare R2, un servicio de almacenamiento de Cloudflare cuyos servidores pueden estar fuera del país.
              Allí no son públicas: solo se ven a través de la app. Tu cuenta y el resto de los datos quedan en nuestra
              base de datos.
            </li>
          </ul>
        </Seccion>

        <Seccion titulo="Versión de demostración">
          <p>
            La demo publicada en GitHub Pages guarda tu cuenta y tus reportes en tu navegador. Cuando enviás una foto
            para analizar, el navegador manda una copia reducida de la foto, sin metadatos, junto con la dirección, la
            ubicación y el comentario, a un servicio en Cloudflare que la analiza con inteligencia artificial. Si la
            foto muestra un bache, esos datos quedan guardados en Cloudflare hasta que nuestro servidor los copia,
            y después se borran de ahí. Tu nombre y tu email no se envían: el reporte queda a nombre de «Vecinos».
          </p>
        </Seccion>

        <Seccion titulo="Cuánto tiempo los guardamos">
          <ul className="list-disc space-y-1 pl-5">
            <li>Tu cuenta y tus reportes se guardan mientras la cuenta exista o hasta que pidas borrarlos.</li>
            <li>Los reportes de baches ya reparados se conservan como registro del trabajo hecho.</li>
            <li>
              Hacemos copias de respaldo diarias para no perder datos. Cuando algo se borra, puede seguir en esas
              copias hasta 14 días; después se borra también de ahí.
            </li>
          </ul>
        </Seccion>

        <Seccion titulo="Tus derechos">
          <p>
            Podés borrar tu cuenta cuando quieras desde <strong>Mi cuenta</strong>, en el menú. Se borran tu nombre, tu
            email, tu contraseña, tus votos y los reportes que todavía no llegaron al mapa. También podés pedirnos ver
            qué datos tuyos tenemos o corregirlos: escribinos a <Contacto /> desde el email de tu cuenta y te
            respondemos a la brevedad. La
            Constitución Nacional del Paraguay (artículo 135, hábeas data) te reconoce el derecho de acceder a tus datos
            y de pedir que se corrijan o se borren cuando sean erróneos o afecten tus derechos.
          </p>
          <p>
            Los baches que ya están en el mapa siguen publicados después de borrar la cuenta, pero sin tu nombre, tu
            email ni tu comentario, para que se puedan reparar y quede registro del trabajo.
          </p>
        </Seccion>

        <Seccion titulo="Seguridad">
          <p>
            Protegemos los datos con contraseñas cifradas, sesiones que vencen, límites de intentos y permisos según el
            rol de cada usuario. Ningún sistema es infalible: si detectamos un problema que afecte tus datos, te vamos a
            avisar.
          </p>
        </Seccion>

        <Seccion titulo="Cambios en esta política">
          <p>
            Si cambiamos esta política, vamos a actualizar la fecha de arriba y, si el cambio es importante, avisarlo en
            la app.
          </p>
        </Seccion>

        <p className="mt-10 text-center text-sm text-neutral-500">
          <Link to="/login" className="font-semibold text-neutral-900 underline">Ir a la app</Link>
        </p>
      </article>
    </div>
  )
}
