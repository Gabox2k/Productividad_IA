export function ComentarioIncidente({ comentario }: { comentario?: string | null }) {
  if (!comentario) return null
  return (
    <div className="my-2 min-w-0 text-sm">
      <span className="block text-xs font-medium text-neutral-500">Incidente reportado</span>
      <p className="whitespace-pre-line [overflow-wrap:anywhere] text-neutral-700">{comentario}</p>
    </div>
  )
}
