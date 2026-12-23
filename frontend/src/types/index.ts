export type Rol = "usuario" | "trabajador" | "admin"

export interface Usuario {
  id: number
  nombre: string
  email: string
  rol: Rol
}

export interface UsuarioAdmin extends Usuario {
  creado_en: string
}

export type Categoria = "BAJO" | "MEDIO" | "ALTO" | "CRÍTICO" | "CRITICO"
export type Estado = "pendiente" | "reparado"
export type VotoReparacion = "reparado" | "roto"
// Estado del análisis con IA: el reporte se recibe al instante y se analiza
// después, por orden de llegada. Solo los "listo" aparecen en los mapas.
export type EstadoAnalisis = "pendiente" | "analizando" | "listo" | "rechazado" | "error"

// Votación de los vecinos sobre la última reparación: cuando una opción llega a
// `votos_necesarios`, se cierra la consulta o el bache vuelve a pendiente.
export interface VotosReparacion {
  votos_reparado: number
  votos_roto: number
  votos_necesarios: number
  mi_voto: VotoReparacion | null
}

export interface Reporte extends VotosReparacion {
  id: number
  direccion: string
  latitud: number
  longitud: number
  nivel_peligro: number | null
  categoria: Categoria | null
  dimension_estimada: string | null
  profundidad_estimada: string | null
  ubicacion_en_via: string | null
  descripcion: string | null
  comentario_incidente?: string | null
  riesgos: string | null
  recomendacion: string | null
  estado: Estado
  // null si la IA lo rechazó (la foto se borra).
  archivo_url: string | null
  archivo_tipo: "imagen" | "video"
  creado_en: string
  reparado_en: string | null
  reparado_por: number | null
  reparacion_confirmada: 0 | 1
  reparacion_foto_url: string | null
  reparacion_materiales: string | null
  en_progreso_por: number | null
  en_progreso_hasta: string | null
  // Solo en los reportes propios (y para el personal).
  analisis_estado?: EstadoAnalisis
  analisis_posicion?: number | null
  usuario_nombre?: string
  usuario_email?: string
  reparado_por_nombre?: string
}

export type RespuestaReparacion = Pick<Reporte, "id" | "estado" | "reparacion_confirmada"> & VotosReparacion

export interface Ruta {
  distancia_metros: number
  duracion_segundos: number
  coordenadas: [number, number][]
}
