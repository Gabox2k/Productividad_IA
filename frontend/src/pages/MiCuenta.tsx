import { useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { useAuth } from "../context/auth"
import { esDemo } from "../services/demo"

const ROLES = { usuario: "Vecino/a", trabajador: "Personal de reparación", admin: "Administración" } as const

export function MiCuenta() {
  const { usuario, borrarCuenta } = useAuth()
  const [confirmando, setConfirmando] = useState(false)
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [borrando, setBorrando] = useState(false)

  if (!usuario) return null
  const esPerfilDeEjemplo = esDemo && usuario.id <= 3

  async function confirmar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBorrando(true)
    try {
      await borrarCuenta(password)
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo borrar la cuenta.")
      setBorrando(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-bold text-neutral-900">Mi cuenta</h1>

      <dl className="mt-6 grid grid-cols-1 gap-4 rounded-2xl border border-neutral-200 bg-white p-6 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-neutral-500">Nombre</dt>
          <dd className="mt-1 font-semibold text-neutral-900 break-words">{usuario.nombre}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Email</dt>
          <dd className="mt-1 font-semibold text-neutral-900 break-words">{usuario.email}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Rol</dt>
          <dd className="mt-1 font-semibold text-neutral-900">{ROLES[usuario.rol]}</dd>
        </div>
      </dl>

      <section className="mt-8 rounded-2xl border border-red-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-neutral-900">Borrar mi cuenta</h2>
        {esDemo ? (
          <p className="mt-2 text-sm leading-relaxed text-neutral-700">
            Se borran de este navegador tu cuenta, tus reportes y sus fotos. No se puede deshacer.
          </p>
        ) : (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-700">
            <li>Se borran tu nombre, tu email, tu contraseña y tus votos.</li>
            <li>Se borran los reportes que todavía no llegaron al mapa, con sus fotos.</li>
            <li>
              Los baches que ya están en el mapa siguen publicados, sin tu nombre, tu email ni tu comentario, para que
              se puedan reparar.
            </li>
            <li>No se puede deshacer.</li>
          </ul>
        )}
        <p className="mt-2 text-sm text-neutral-500">
          Más detalles en la{" "}
          <Link to="/privacidad" className="font-semibold text-neutral-900 underline">política de privacidad</Link>.
        </p>

        {esPerfilDeEjemplo ? (
          <p className="mt-4 text-sm text-neutral-600">
            Los perfiles de ejemplo no se pueden borrar. Creá tu propia cuenta para probarlo.
          </p>
        ) : !confirmando ? (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            className="mt-4 rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50"
          >
            Borrar mi cuenta
          </button>
        ) : (
          <form onSubmit={confirmar} className="mt-4 flex flex-col gap-3">
            <label htmlFor="borrar-password" className="text-sm font-medium text-neutral-700">
              Escribí tu contraseña para confirmar
            </label>
            <input
              id="borrar-password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full max-w-sm rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={borrando || !password}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
              >
                {borrando ? "Borrando…" : "Borrar mi cuenta para siempre"}
              </button>
              <button
                type="button"
                disabled={borrando}
                onClick={() => {
                  setConfirmando(false)
                  setPassword("")
                  setError(null)
                }}
                className="rounded-lg px-4 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-100"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}
