import type { TreeNode } from '../../utils/hierarchyEditor'

/** Compare editable values only. Reloading can add defaults or normalize edge metadata. */
export function itemLabels(items: { id: string; label: string }[] = []) {
  return items.map(({ id, label }) => [id, label])
}

export function treeValues(roots: TreeNode[]): unknown[] {
  return roots.map(({ id, label, vertical, fontFamily, fontSize, spacing, children }) =>
    [id, label, vertical, fontFamily, fontSize, spacing, treeValues(children)])
}
