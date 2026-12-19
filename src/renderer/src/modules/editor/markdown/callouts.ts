/**
 * GitHub 提示块（`> [!NOTE]`）的共用定义。
 *
 * 语言标签与设计稿一致：note=说明 / tip=提示 / important=重要 /
 * warning=注意 / caution=警告。只读预览与富编辑器共用这一份，避免两处漂移。
 */
export const calloutKinds = ['note', 'tip', 'important', 'warning', 'caution'] as const

export type CalloutKind = (typeof calloutKinds)[number]

export const calloutLabels: Record<CalloutKind, string> = {
  note: '说明',
  tip: '提示',
  important: '重要',
  warning: '注意',
  caution: '警告'
}

/** `[!NOTE]` 后同一行剩下的内容就是自定义标题（GitHub 的语义）。 */
export const calloutMarkerPattern = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n]*)/

export function normalizeCalloutKind(value: unknown): CalloutKind | null {
  const kind = String(value ?? '')
    .trim()
    .toLowerCase()
  return (calloutKinds as readonly string[]).includes(kind) ? (kind as CalloutKind) : null
}

export function getCalloutLabel(kind: unknown): string {
  const normalized = normalizeCalloutKind(kind)
  return normalized ? calloutLabels[normalized] : String(kind ?? '')
}
