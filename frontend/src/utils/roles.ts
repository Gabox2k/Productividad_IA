import type { Rol } from "../types"

// Pantalla de inicio de cada rol.
export const INICIO_POR_ROL: Record<Rol, string> = {
  usuario: "/reportar",
  trabajador: "/mapa",
  admin: "/mapa",
}
