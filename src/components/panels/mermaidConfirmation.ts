export function confirmMermaidWarnings(warnings: string[], language: string): boolean {
  if (!warnings.length) return true
  const question = language.startsWith('en')
    ? 'Continue with the import? (' + warnings.length + ' warnings)'
    : '共 ' + warnings.length + ' 处限制，仍要导入吗？'
  return window.confirm([...warnings.slice(0, 5), '', question].join('\n'))
}
