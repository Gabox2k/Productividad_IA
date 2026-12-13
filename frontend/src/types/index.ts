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

export interface Reporte {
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
  archivo_url: string
  archivo_tipo: "imagen" | "video"
  creado_en: string
  reparado_en: string | null
  reparado_por: number | null
  reparacion_confirmada: 0 | 1
  reparacion_foto_url: string | null
  reparacion_materiales: string | null
  en_progreso_por: number | null
  en_progreso_hasta: string | null
  usuario_nombre?: string
  usuario_email?: string
  reparado_por_nombre?: string
}

export type RespuestaReparacion = Pick<Reporte, "id" | "estado" | "reparacion_confirmada">

export interface Ruta {
  distancia_metros: number
  duracion_segundos: number
  coordenadas: [number, number][]
}
