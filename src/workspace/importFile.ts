import type { LabelReview } from '../utils/erEditor'
import type { ConfigMap, DiagramType } from '../types/diagram'
import { parseConfigPatch } from '../utils/configSerialize'
import { parseEditorDiagram, parseQuickFile, quickFormatTypes } from '../utils/editorInput'
import { parseProjectFile, type ImportedProject } from './documents'

export type ImportReview =
  | { kind: 'replace'; configs: Partial<ConfigMap>; warnings: string[]; sql?: string; labels?: LabelReview }
  | { kind: 'project'; project: ImportedProject }

export function parseJsonImport(text: string): ImportReview | null {
  try {
    const file = JSON.parse(text)
    if (file?.format || file?.drawings) {
      const project = parseProjectFile(file)
      return project && { kind: 'project', project }
    }
    const configs = parseConfigPatch(text)
    return configs && { kind: 'replace', configs, warnings: [] }
  } catch { return null }
}

export async function importFile(file: File, active: DiagramType, language: string, model: boolean, signal: AbortSignal): Promise<ImportReview> {
  const text = await file.text()
  const trimmed = text.trim()
  const en = language.startsWith('en')
  signal.throwIfAborted()
  if (/\.json$/i.test(file.name) || /^[{[]/.test(trimmed)) {
    const result = parseJsonImport(text)
    if (!result) throw Error(en ? 'Invalid diagram or project JSON.' : 'JSON 格式不正确，请检查图表或项目数据。')
    return result
  }
  if (/\.sql$/i.test(file.name) || /^create\s+table\b/i.test(trimmed)) {
    const [{ parseSql }, { loadLocalRoles }, { sqlWithReview }] = await Promise.all([
      import('../utils/sqlParser'), import('../utils/loadLocalRoles'), import('../utils/sqlLabelReview'),
    ])
    const parsed = parseSql(text)
    if (!parsed.tables.length || parsed.errors.length)
      throw Error(parsed.errors.join('\n') || (en ? 'Missing CREATE TABLE statement.' : '未识别到有效的 CREATE TABLE 语句。'))
    const predictRole = model ? await loadLocalRoles(signal) : undefined
    signal.throwIfAborted()
    const { config: er, review: labels } = sqlWithReview(parsed, predictRole)
    return { kind: 'replace', configs: { er }, warnings: parsed.warnings, sql: text, labels }
  }
  if (/\.(mmd|mermaid)$/i.test(file.name) || /^(?:\x60{3}mermaid\s*)?(?:sequenceDiagram|classDiagram(?:-v2)?|(?:flowchart|graph)\s+(?:TD|TB|LR|BT|RL))\b/i.test(trimmed)) {
    const [{ inferMermaidType }, { parseMermaidInput, mermaidToJson }] = await Promise.all([
      import('../utils/mermaidSource'), import('../utils/mermaidInput'),
    ])
    const inferred = inferMermaidType(text)
    const type = inferred === 'flowchart' && (active === 'deployment' || active === 'activity') ? active : inferred
    const parsed = parseMermaidInput(type, text, language)
    if (!parsed) throw Error(en ? 'Invalid Mermaid diagram.' : 'Mermaid 语法无法解析，未替换原图。')
    const config = parseEditorDiagram(type, mermaidToJson(type, parsed.state))
    return { kind: 'replace', configs: { [type]: config }, warnings: parsed.warnings }
  }
  const md = /^#[ \t]/m.test(trimmed)
  if (!md && !quickFormatTypes.includes(active))
    throw Error(en ? 'Use JSON or switch to a use case, structure or entity diagram.' : '纯文本请切换到用例图、功能结构图或实体属性图后导入。')
  const quick = parseQuickFile(text, active, language)
  if (!quick) throw Error(en ? 'Invalid or empty quick format.' : '未识别到有效数据，请检查引号、分隔符和标题。')
  return { kind: 'replace', ...quick }
}
