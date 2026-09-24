import type { Reporte } from "../types"

// Constancia que dejó el trabajador al cerrar el bache. Los reportes
// reparados antes de que la evidencia fuera obligatoria (y los que cierra el
// admin desde el mapa) no tienen nada que mostrar.
export function EvidenciaReparacion({ reporte }: { reporte: Reporte }) {
  if (reporte.estado !== "reparado") return null
  if (!reporte.reparacion_foto_url && !reporte.reparacion_materiales) return null

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-green-200 bg-green-50 p-2.5">
      <p className="text-xs font-semibold text-green-900">🛠️ Constancia de la reparación</p>
      {reporte.reparacion_foto_url && (
        <img
          src={reporte.reparacion_foto_url}
          alt="Bache reparado"
          className="w-full rounded-lg object-cover"
        />
      )}
      {reporte.reparacion_materiales && (
        <p className="text-xs text-green-900">
          <span className="font-medium">Usó:</span> {reporte.reparacion_materiales}
        </p>
      )}
      <p className="text-xs text-green-700">
        {reporte.reparado_por_nombre ? `Por ${reporte.reparado_por_nombre}` : "Reparado"}
        {reporte.reparado_en && ` · ${new Date(reporte.reparado_en).toLocaleDateString("es-PY")}`}
      </p>
    </div>
  )
}
