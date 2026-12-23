import type { Reporte } from "../types"

// Todavía en la cola de la IA (esperando o analizándose).
export function enAnalisis(reporte: Reporte) {
  return reporte.analisis_estado === "pendiente" || reporte.analisis_estado === "analizando"
}

// Ya analizado y confirmado como bache (los reportes sin estado son anteriores
// a la cola, o de la demo, y ya venían analizados).
export function analizado(reporte: Reporte) {
  return !reporte.analisis_estado || reporte.analisis_estado === "listo"
}
