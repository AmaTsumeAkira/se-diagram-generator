import type { Node } from '@xyflow/react'
import type { DiagramNodeData } from '../types/diagram'

export function safeLabel(data: Record<string, unknown>): string {
  return (data.label as string) || ''
}

export function fontSize(data?: Record<string, unknown>): number {
  return (data?.fontSize as number) || 14
}

export function fontFamily(data?: Record<string, unknown>): string {
  return (data?.fontFamily as string) || 'SimSun'
}

export function textWidth(s: string, fs: number): number {
  let w = 0
  for (const ch of s) w += ch.charCodeAt(0) > 127 ? fs : fs * 0.6
  return w
}

export function bounds(nodes: { x: number; y: number; w?: number; h?: number }[]) {
  if (nodes.length === 0) return { x: 0, y: 0, w: 400, h: 300 }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  nodes.forEach((n) => {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + (n.w || 80)); maxY = Math.max(maxY, n.y + (n.h || 30))
  })
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/**
 * 结构图节点的方框几何（唯一定义）。
 *
 * 必须让「画方框」和「画连线」共用同一个尺寸函数：此前连线只认 `measured.width || 80`，
 * 而方框还有「按字数估算宽度」的兜底，导致长标签节点（如根节点「公寓报修管理系统」
 * 实际宽 121.6px）的竖线从 x+40 而不是 x+60.8 下垂 —— 所有竖线都不居中。
 */
export function structureBox(n: Node<DiagramNodeData>): { w: number; h: number } {
  const fs = (n.data.fontSize as number) || 14
  if (n.data.vertical) {
    return { w: Math.max(18, fs * 1.2), h: (n.data.nodeH as number) || 110 }
  }
  const label = String(n.data.label ?? '')
  const h = (n.data.nodeH as number) || fs * 1.6
  const w = (n.data.nodeW as number) || n.measured?.width || Math.max(80, label.length * fs * 0.8 + 32)
  return { w, h }
}

/** The frame and the router reserve the same title band and side margins. */
export function erGroupBox(items: { x: number; y: number; w: number; h: number }[], title: string) {
  const b = bounds(items)
  const w = Math.max(b.w + 52, Math.ceil(textWidth(title, 12)) + 40)
  return { x: b.x + (b.w - w) / 2, y: b.y - 52, w, h: b.h + 78 }
}

/** Score new placements and check saved diagrams against the same visible frames. */
export function erGroupRegions<T extends { group?: string; x: number; y: number; w: number; h: number }>(boxes: T[]) {
  const groups = new Map<string, T[]>()
  for (const box of boxes) {
    if (!box.group) continue
    const members = groups.get(box.group) ?? []
    members.push(box)
    groups.set(box.group, members)
  }
  return Array.from(groups, ([name, members]) => {
    const frame = erGroupBox(members, name)
    const intruders = boxes.filter(b => b.group !== name &&
      b.x < frame.x + frame.w && b.x + b.w > frame.x &&
      b.y < frame.y + frame.h && b.y + b.h > frame.y)
    return { frame, members, intruders }
  })
}
