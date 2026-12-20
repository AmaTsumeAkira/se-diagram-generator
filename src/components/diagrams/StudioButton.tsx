import type { Tool } from './arrangementTools'

export function StudioButton({ tool, text = false }: { tool: Tool; text?: boolean }) {
  const { label, Icon, run, active, disabled } = tool
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={run}>
      <Icon size={16} aria-hidden />
      {text && <span>{label}</span>}
    </button>
  )
}
