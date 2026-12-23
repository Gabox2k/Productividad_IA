import { createContext, use } from "react"
import type { Rol, Usuario } from "../types"

export interface AuthContextValue {
  usuario: Usuario | null
  cargando: boolean
  avisoSesion: string | null
  login: (email: string, password: string) => Promise<Usuario>
  entrarDemo: (rol: Rol) => void
  registro: (nombre: string, email: string, password: string) => Promise<void>
  logout: () => void
  borrarCuenta: (password: string) => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = use(AuthContext)
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>")
  return ctx
}
