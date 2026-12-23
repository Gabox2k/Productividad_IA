import { useState, type FormEvent } from "react"
import { Link, Navigate, useNavigate } from "react-router-dom"
import { INICIO_POR_ROL } from "../utils/roles"
import { useAuth } from "../context/auth"
import { esDemo } from "../services/demo"

export function Registro() {
  const { usuario, registro, login } = useAuth()
  const navigate = useNavigate()
  const [nombre, setNombre] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [acepta, setAcepta] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)

  if (usuario) {
    return <Navigate to={INICIO_POR_ROL[usuario.rol]} replace />
  }

  async function manejarSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setCargando(true)
    try {
      await registro(nombre, email, password)
      if (esDemo) {
        await login(email, password)
        navigate("/reportar", { replace: true })
      } else {
        navigate("/login")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la cuenta.")
    } finally {
      setCargando(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#faf7f2] p-4">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-lg">🚧</div>
          <h1 className="text-lg font-bold text-neutral-900">Analizador de Baches</h1>
        </div>

        <h2 className="mb-4 text-xl font-semibold text-neutral-900">Crear cuenta</h2>
        {esDemo && (
          <p className="mb-4 text-sm text-neutral-600">
            Tu cuenta y tus reportes se guardan en este navegador. Elegí una contraseña exclusiva para esta demo.
          </p>
        )}

        <form onSubmit={manejarSubmit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="registro-nombre" className="mb-1 block text-sm font-medium text-neutral-700">Nombre</label>
            <input
              id="registro-nombre"
              autoComplete="name"
              type="text"
              required
              maxLength={100}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Tu nombre"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
          </div>
          <div>
            <label htmlFor="registro-email" className="mb-1 block text-sm font-medium text-neutral-700">Email</label>
            <input
              id="registro-email"
              autoComplete="username"
              type="email"
              maxLength={254}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="tu@email.com"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
          </div>
          <div>
            <label htmlFor="registro-password" className="mb-1 block text-sm font-medium text-neutral-700">Contraseña</label>
            <input
              id="registro-password"
              autoComplete="new-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
          </div>

          <label className="flex items-start gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              required
              checked={acepta}
              onChange={(e) => setAcepta(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-neutral-900"
            />
            <span>
              Leí y acepto la{" "}
              <Link to="/privacidad" className="font-semibold text-neutral-900 underline">
                política de privacidad
              </Link>
              .
            </span>
          </label>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={cargando}
            className="mt-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-bold text-neutral-900 transition-colors hover:bg-amber-300 disabled:opacity-60"
          >
            {cargando ? "Creando cuenta…" : "Crear cuenta"}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-neutral-500">
          ¿Ya tenés cuenta?{" "}
          <Link to="/login" className="font-semibold text-neutral-900 underline">
            Iniciá sesión
          </Link>
        </p>
        <p className="mt-3 text-center text-xs text-neutral-400">
          <Link to="/privacidad" className="underline hover:text-neutral-700">Política de privacidad</Link>
        </p>
      </div>
    </div>
  )
}
