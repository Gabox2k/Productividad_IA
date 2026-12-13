import { useAuth } from "../context/AuthContext"
import type { Rol } from "../types"

const opciones: { rol: Rol; titulo: string; detalle: string }[] = [
  { rol: "usuario", titulo: "Ciudadano", detalle: "Reportá un bache y revisá su reparación." },
  { rol: "trabajador", titulo: "Trabajador", detalle: "Consultá el mapa y registrá una reparación." },
  { rol: "admin", titulo: "Administrador", detalle: "Supervisá los reportes y los roles de usuarios." },
]

export function AccesoDemo() {
  const { entrarDemo } = useAuth()
  return (
    <details className="mt-5 border-t border-neutral-200 pt-4">
      <summary className="cursor-pointer text-sm font-semibold text-neutral-700">Explorar perfiles de ejemplo</summary>
      <div className="mt-3 grid gap-2">
          {opciones.map(({ rol, titulo, detalle }) => (
            <button key={rol} onClick={() => entrarDemo(rol)}
              className="group flex items-center justify-between gap-3 rounded-xl border border-neutral-200 p-4 text-left hover:border-amber-400 hover:bg-amber-50 focus-visible:outline-amber-500">
              <span>
                <strong className="block text-neutral-900">{titulo}</strong>
                <span className="text-sm text-neutral-600">{detalle}</span>
              </span>
              <span aria-hidden="true" className="text-lg text-amber-700">→</span>
            </button>
          ))}
      </div>
    </details>
  )
}
