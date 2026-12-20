import { indexErDiamonds } from './erRelationNormalize'

/**
 * ER 图正交寻线引擎
 *
 * 输入：实体盒 + 联系列表（只描述“谁连谁”）
 * 输出：每条联系的正交折线、菱形落点、基数文字落点
 *
 * 策略（由简到繁，取第一个无障碍方案）：
 *   1. 直线     —— 源/目标同行或同列时直接贯通
 *   2. Z 型干线 —— 源实体就近引出“脊线”→ 竖直/水平公共干线 → 分支进入目标
 *      （同一实体同一侧联系共用干线，形成参考图那种整齐的“总线 + 分叉”）
 *   3. 外绕     —— 目标前方被其它实体遮挡时，绕到其上方/下方再俯冲进入
 *   4. 兜底     —— 单折 L 型
 *
 * 全程做障碍检测，菱形与基数文字自动避让，保证不压实体、不互相重叠。
 */

export interface ERBoxInput {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface ERRelationInput {
  sourceSide?: 'NORTH' | 'EAST' | 'SOUTH' | 'WEST'
  targetSide?: 'NORTH' | 'EAST' | 'SOUTH' | 'WEST'
  id: string
  label: string
  srcId: string
  tgtId: string
  sourceRole?: string
  targetRole?: string
  srcCard: string
  tgtCard: string
}

export interface ERRoutedRelation {
  id: string
  label: string
  /** 正交折线（源实体边缘 → … → 目标实体边缘） */
  points: number[][]
  /** 菱形中心落点 */
  diamond: { x: number; y: number }
  /** 源端基数文字落点（全局放置前为 null） */
  srcCardAt: { x: number; y: number } | null
  /** 目标端基数文字落点（全局放置前为 null） */
  tgtCardAt: { x: number; y: number } | null
}

interface Box {
  id: string
  x: number
  y: number
  r: number
  b: number
  cx: number
  cy: number
}

interface Rect {
  id: string
  x: number
  y: number
  r: number
  b: number
}

/** 实体边缘到干线的默认间距 */
const GAP = 40
/** 障碍膨胀，避免线贴边 */
const PAD = 10
/** 菱形落点的安全边距（比连线更小，便于在贴近目标的分支段上落脚） */
const PAD_DIA = 3
/**
 * 额外障碍（字段扇区）的外扩量。
 *
 * 取 36 而不是 PAD(10)：联系菱形自身有 28px 半宽，而菱形落点就在路径上 ——
 * 路径只离扇区 10px 时，菱形的尖角仍会搭到字段椭圆上（实测擦碰 3px）。
 */
const PAD_EXTRA = 120
/** 两端各偏移不足 8px 时，可尝试共用一个精确的横坐标或纵坐标。 */
const PORT_ALIGNMENT = 16
/** 菱形尺寸 */
const DW = 56
const DH = 32
/** 绕行走廊距整体外框的距离 */
const MARGIN = 36

const toBox = (b: ERBoxInput): Box => ({
  id: b.id,
  x: b.x,
  y: b.y,
  r: b.x + b.w,
  b: b.y + b.h,
  cx: b.x + b.w / 2,
  cy: b.y + b.h / 2,
})

/**
 * 障碍命中计数（返回命中数，语义与原实现完全一致）。
 *
 * 原实现是"每个候选路径 × 每个线段 × 全部障碍"的三重循环，障碍数一多就成瓶颈
 * （实测 60 实体 4.1ms/次寻线）。这里改成**均匀网格空间索引**：
 * 线段只查询它经过的那几格，命中约 1~3 个障碍 —— 结果不变，快一个数量级。
 */
export interface RectHitCounter {
  count(pts: number[][], exclude: Set<string>): number
}

function buildRectIndex(rects: Rect[], cell = 180): RectHitCounter {
  if (!rects.length) return { count: () => 0 }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const r of rects) {
    if (r.x < minX) minX = r.x
    if (r.y < minY) minY = r.y
    if (r.r > maxX) maxX = r.r
    if (r.b > maxY) maxY = r.b
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1)
  const rows = Math.max(1, Math.ceil((maxY - minY) / cell) + 1)
  const buckets: number[][] = Array.from({ length: cols * rows }, () => [])
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

  rects.forEach((r, i) => {
    const c0 = clamp(Math.floor((r.x - minX) / cell), 0, cols - 1)
    const c1 = clamp(Math.floor((r.r - minX) / cell), 0, cols - 1)
    const r0 = clamp(Math.floor((r.y - minY) / cell), 0, rows - 1)
    const r1 = clamp(Math.floor((r.b - minY) / cell), 0, rows - 1)
    for (let rr = r0; rr <= r1; rr++) {
      for (let cc = c0; cc <= c1; cc++) buckets[rr * cols + cc].push(i)
    }
  })

  // 用时间戳去重：同一障碍在多个格子里出现时，同一线段只算一次
  const stamp = new Int32Array(rects.length).fill(-1)
  let tick = 0

  return {
    count(pts, exclude) {
      let hits = 0
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = pts[i]
        const [x2, y2] = pts[i + 1]
        const segMinX = Math.min(x1, x2)
        const segMaxX = Math.max(x1, x2)
        const segMinY = Math.min(y1, y2)
        const segMaxY = Math.max(y1, y2)
        tick++
        // 正交线段只会落在同一行或同一列的少数格里
        const c0 = clamp(Math.floor((segMinX - minX) / cell), 0, cols - 1)
        const c1 = clamp(Math.floor((segMaxX - minX) / cell), 0, cols - 1)
        const r0 = clamp(Math.floor((segMinY - minY) / cell), 0, rows - 1)
        const r1 = clamp(Math.floor((segMaxY - minY) / cell), 0, rows - 1)
        for (let rr = r0; rr <= r1; rr++) {
          const base = rr * cols
          for (let cc = c0; cc <= c1; cc++) {
            const bucket = buckets[base + cc]
            for (let k = 0; k < bucket.length; k++) {
              const idx = bucket[k]
              if (stamp[idx] === tick) continue
              stamp[idx] = tick
              const o = rects[idx]
              if (exclude.size && exclude.has(o.id)) continue
              if (!(segMaxX < o.x || segMinX > o.r || segMaxY < o.y || segMinY > o.b)) hits++
            }
          }
        }
      }
      return hits
    },
  }
}

/** 已路由的线段（用于"避让已有连线"） */
interface PlacedSeg {
  h: boolean
  k: number
  a: number
  b: number
}

function segsOf(pts: number[][]): PlacedSeg[] {
  const out: PlacedSeg[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[i + 1]
    const h = Math.abs(y1 - y2) < 0.5
    out.push({
      h,
      k: h ? y1 : x1,
      a: Math.min(h ? x1 : y1, h ? x2 : y2),
      b: Math.max(h ? x1 : y1, h ? x2 : y2),
    })
  }
  return out
}

/**
 * "已路由线段"的空间索引（可变，边路由边加）。
 *
 * 直接两两比较是 O(候选段 × 已路由段)：n=80 时已路由段累积到 ~470 条，
 * 每次寻线要多出几百万次比较 —— 这是加了避让项之后最大的性能坑。
 * 用均匀网格把已路由段分桶，查询时只看线段经过的那几格，退回到 O(1~3)。
 */
class PlacedSegIndex {
  private buckets = new Map<string, PlacedSeg[]>()

  private static key(cx: number, cy: number) {
    return `${cx},${cy}`
  }

  private static span(seg: PlacedSeg): { c0: number; c1: number; r0: number; r1: number } {
    const cell = 180
    if (seg.h) {
      return {
        c0: Math.floor(seg.a / cell),
        c1: Math.floor(seg.b / cell),
        r0: Math.floor((seg.k - 1) / cell),
        r1: Math.floor((seg.k + 1) / cell),
      }
    }
    return {
      c0: Math.floor((seg.k - 1) / cell),
      c1: Math.floor((seg.k + 1) / cell),
      r0: Math.floor(seg.a / cell),
      r1: Math.floor(seg.b / cell),
    }
  }

  add(segs: PlacedSeg[]): void {
    for (const seg of segs) {
      const { c0, c1, r0, r1 } = PlacedSegIndex.span(seg)
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const k = PlacedSegIndex.key(c, r)
          const list = this.buckets.get(k)
          if (list) list.push(seg)
          else this.buckets.set(k, [seg])
        }
      }
    }
  }

  /** 全部已路由线段（去重）—— 标注打分用 */
  all(): PlacedSeg[] {
    const out: PlacedSeg[] = []
    const seen = new Set<PlacedSeg>()
    for (const list of this.buckets.values()) {
      for (const seg of list) {
        if (seen.has(seg)) continue
        seen.add(seg)
        out.push(seg)
      }
    }
    return out
  }

  count(pts: number[][]): number {
    if (!this.buckets.size) return 0
    let n = 0
    const seen = new Set<PlacedSeg>()
    for (const seg of segsOf(pts)) {
      const { c0, c1, r0, r1 } = PlacedSegIndex.span(seg)
      seen.clear()
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const list = this.buckets.get(PlacedSegIndex.key(c, r))
          if (!list) continue
          for (const t of list) {
            if (seen.has(t) || seg.h === t.h) continue
            seen.add(t)
            const H = seg.h ? seg : t
            const V = seg.h ? t : seg
            if (V.k > H.a + 1 && V.k < H.b - 1 && H.k > V.a + 1 && H.k < V.b - 1) n++
          }
        }
      }
    }
    return n
  }
}

/** 合并相邻重复点 */
function dedupe(pts: number[][]): number[][] {
  const result: number[][] = []
  for (const point of pts) {
    const last = result[result.length - 1]
    if (last && Math.abs(last[0] - point[0]) < 0.01 && Math.abs(last[1] - point[1]) < 0.01) continue
    result.push(point)
    while (result.length >= 3) {
      const [a, b, c] = result.slice(-3)
      const straight = (a[0] === b[0] && b[0] === c[0] && (b[1] - a[1]) * (c[1] - b[1]) >= 0) ||
        (a[1] === b[1] && b[1] === c[1] && (b[0] - a[0]) * (c[0] - b[0]) >= 0)
      if (!straight) break
      result.splice(result.length - 2, 1)
    }
  }
  return result
}

export function isOrtho(pts: number[][]): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i][0] !== pts[i + 1][0] && pts[i][1] !== pts[i + 1][1]) return false
  }
  return true
}

/** 基数文字离开实体盒后的净空 */
const CARD_CLEAR = 12
/** 落在实体盒外之后再沿路径多推的余量 */
const CARD_PUSH = 10
/** 同一对实体的多条联系之间，平行车道的间距（需大于实体半高 + 菱形半高 + 余量） */
const LANE_GAP = 48
/** 车道候选在实体两侧的引出段长度 */
const LANE_STUB = 24
/** 平行车道候选偏移（按需递增，取第一个不与既有折线重叠的方案） */
const LANE_OFFSETS = [LANE_GAP, -LANE_GAP, LANE_GAP * 2, -LANE_GAP * 2]
/** 与同对实体既有折线重叠的代价（须大于"多绕两个弯"的代价，才会主动分道） */
const LANE_PENALTY = 45
/** 外绕走廊的代价：按引擎既定策略（直线 → 干线 → 外绕 → 兜底），外绕应排在干线之后 */
const CORRIDOR_PENALTY = 30
/**
 * 与"已路由连线"相交的惩罚。
 * 寻线是逐条进行的，此前每条只关心障碍，对其它连线一无所知 —— 于是"各走各的"必然产生交叉。
 * 加这一项后，候选路线会主动绕开已经画好的线。实测 60 / 200 / 600 对计算结果完全相同，
 * 取 200 是因为它还能把「直接铺网格渲染」这条路径上的 5 个交叉一起消掉；
 * 而 200 远小于避障的 1000，所以永远不会为了避让而穿过实体。
 */
const CROSS_PENALTY = 200

/** 一条正交片段：h=是否水平，k=固定坐标（水平记 y / 垂直记 x），[a,b]=变化区间 */
interface OrthoSeg {
  h: boolean
  k: number
  a: number
  b: number
}

function pathSegs(pts: number[][]): OrthoSeg[] {
  const segs: OrthoSeg[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[i + 1]
    const h = Math.abs(y1 - y2) < 0.5
    segs.push({
      h,
      k: Math.round(h ? y1 : x1),
      a: Math.round(Math.min(h ? x1 : y1, h ? x2 : y2)),
      b: Math.round(Math.max(h ? x1 : y1, h ? x2 : y2)),
    })
  }
  return segs
}

/** 共线重叠长度（不同轴/不同坐标 → 0） */
function overlapLen(s1: OrthoSeg, s2: OrthoSeg): number {
  if (s1.h !== s2.h || Math.abs(s1.k - s2.k) > 0.5) return 0
  return Math.min(s1.b, s2.b) - Math.max(s1.a, s2.a)
}

/**
 * 与"同一对实体的既有折线"共线重叠的片段数。
 * 必须用共线区间判定而非端点相等：像 [[start],[T.cx,S.cy],[T.cx,T.cy]] 这类
 * 折向目标中心的候选，会与直线候选在视觉上完全重合，但端点并不相同。
 * MIN_OVERLAP 用于忽略每条联系都有的、贴近实体的短引出段。
 */
const MIN_OVERLAP = 40

/**
 * 跨实体对的共线重叠：按"重叠长度"计代价（每 px 权重，`separateOverlaps` 时启用）。
 *
 * 用长度而不是"段数"是有意的：只叠了 40px 的短桩不值得为它绕一个大弯，
 * 而叠了 400px 必须分开。于是 CROSS_PENALTY(200) 自然成为分界 ——
 * 重叠超过 200px 时宁可多一个交叉，因为**两条线压在一起比一个交叉更难读**
 * （交叉还能看出各走各的，压线则完全分不清哪条是哪条）。
 * 上限仍远小于避障的 1000，所以永远不会为了分开而穿过实体。
 */
const OVERLAP_LEN_WEIGHT = 1

function countShared(pts: number[][], used: OrthoSeg[], min = MIN_OVERLAP): number {
  if (used.length === 0) return 0
  let n = 0
  for (const s of pathSegs(pts)) {
    if (used.some((u) => overlapLen(s, u) > min)) n++
  }
  return n
}

/**
 * 与"任意已放置折线"共线重叠的**总长度**（同一片段取与其重叠最长的那一条，避免重复计数）。
 * 与 countShared 的区别：后者数"有几段重叠"，这里量"叠了多长"。
 */
function trimPortStubs(points: number[][]): number[][] {
  const trimmed = points.map((point) => [...point])
  if (trimmed.length < 2) return trimmed
  const shift = (index: number, next: number) => {
    const a = trimmed[index], b = points[next]
    const length = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])
    const distance = Math.min(24, points.length === 2 ? length / 3 : length)
    if (length) trimmed[index] = [a[0] + (b[0] - a[0]) * distance / length, a[1] + (b[1] - a[1]) * distance / length]
  }
  shift(0, 1)
  shift(trimmed.length - 1, trimmed.length - 2)
  return trimmed
}

function sharedLen(pts: number[][], used: OrthoSeg[], min = MIN_OVERLAP): number {
  if (used.length === 0) return 0
  let total = 0
  for (const s of pathSegs(pts)) {
    let worst = 0
    for (const u of used) {
      const l = overlapLen(s, u)
      if (l > worst) worst = l
    }
    if (worst > min) total += worst
  }
  return total
}

/**
 * 从折线的某一端向内推进，找到第一个落在实体盒（外扩 margin）之外的点，
 * 再多推 gap 作为基数文字锚点。
 *
 * 之所以要"走出实体盒"：本引擎的多数候选路径终点落在实体中心，
 * 实体又是图层最上层（白底不透明），若按固定距离（如 30px）回退，
 * 文字会落进实体框里被完全遮住。
 */
export function anchorOutside(
  pts: number[][],
  fromStart: boolean,
  box: { x: number; y: number; r: number; b: number },
  margin = CARD_CLEAR,
  gap = CARD_PUSH,
): { x: number; y: number; horizontal: boolean } {
  if (pts.length < 2) {
    const p = pts[0] || [0, 0]
    return { x: p[0], y: p[1], horizontal: true }
  }
  const seq = fromStart ? pts : [...pts].reverse()
  const outside = (x: number, y: number) =>
    x < box.x - margin || x > box.r + margin || y < box.y - margin || y > box.b + margin

  for (let i = 0; i < seq.length - 1; i++) {
    const [x1, y1] = seq[i]
    const [x2, y2] = seq[i + 1]
    const segLen = Math.hypot(x2 - x1, y2 - y1)
    if (segLen < 0.5) continue
    const ux = (x2 - x1) / segLen
    const uy = (y2 - y1) / segLen
    const steps = Math.max(2, Math.ceil(segLen / 3))
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const px = x1 + (x2 - x1) * t
      const py = y1 + (y2 - y1) * t
      if (outside(px, py)) {
        return { x: px + ux * gap, y: py + uy * gap, horizontal: Math.abs(ux) >= Math.abs(uy) }
      }
    }
  }
  // 极端情况：整条路径都在盒内 —— 沿末端方向硬推出去
  const last = seq[seq.length - 1]
  const prev = seq[seq.length - 2]
  const d = Math.hypot(last[0] - prev[0], last[1] - prev[1]) || 1
  const ux = (last[0] - prev[0]) / d
  const uy = (last[1] - prev[1]) / d
  return { x: last[0] + ux * (margin + gap), y: last[1] + uy * (margin + gap), horizontal: Math.abs(ux) >= Math.abs(uy) }
}

/** Route around each corner. Offset both ends so a loop can coexist with straight neighbors. */
function selfLoopPaths(box: Box, spread: boolean) {
  const dx = spread ? Math.min(32, (box.r - box.x) / 4) : 0
  const dy = spread ? Math.min(18, (box.b - box.y) / 3) : 0
  const paths: number[][][] = []
  for (const sx of [1, -1]) for (const sy of [-1, 1]) {
    const x = sx > 0 ? box.r : box.x, y = sy > 0 ? box.b : box.y
    const portX = box.cx + sx * dx, portY = box.cy + sy * dy
    const outerX = x + sx * 60, outerY = y + sy * 60
    paths.push([[x, portY], [outerX, portY], [outerX, outerY], [portX, outerY], [portX, y]])
  }
  return paths
}

/**
 * 为一组联系计算正交路径与落点。
 * @param boxesIn 实体盒（绝对坐标）
 * @param rels 联系列表
 */
function byIdToInput(box: Box): ERBoxInput {
  return { id: box.id, x: box.x, y: box.y, w: box.r - box.x, h: box.b - box.y }
}

const matchesSide = (point: number[], box: Box, side: ERRelationInput['sourceSide']) => !side ||
  (side === 'NORTH' ? Math.abs(point[0] - box.cx) < 0.5 && Math.abs(point[1] - box.y) < 0.5 :
    side === 'SOUTH' ? Math.abs(point[0] - box.cx) < 0.5 && Math.abs(point[1] - box.b) < 0.5 :
    side === 'EAST' ? Math.abs(point[0] - box.r) < 0.5 && Math.abs(point[1] - box.cy) < 0.5 :
    Math.abs(point[0] - box.x) < 0.5 && Math.abs(point[1] - box.cy) < 0.5)

/** Multiple links may use distinct ports on one face. Check every segment, including interior bends. */
export function hasOrthogonalAnchors(points: number[][], source: ERBoxInput, target: ERBoxInput): boolean {
  const outward = ([x, y]: number[], [nx, ny]: number[], box: ERBoxInput) => {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.01
    if (x === nx && x >= box.x && x <= box.x + box.w) {
      return (near(y, box.y) && ny < y) || (near(y, box.y + box.h) && ny > y)
    }
    if (y === ny && y >= box.y && y <= box.y + box.h) {
      return (near(x, box.x) && nx < x) || (near(x, box.x + box.w) && nx > x)
    }
    return false
  }
  return points.length >= 2 && isOrtho(points) && outward(points[0], points[1], source) &&
    outward(points[points.length - 1], points[points.length - 2], target)
}

/** The general obstacle router prefers a single centered port on each side. */
export function hasCenteredAnchors(points: number[][], source: ERBoxInput, target: ERBoxInput): boolean {
  const valid = (point: number[], next: number[], box: ERBoxInput) => {
    const [x, y] = point, [nx, ny] = next
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5
    return (near(x, box.x) && near(y, cy) && near(ny, cy) && nx < x) ||
      (near(x, box.x + box.w) && near(y, cy) && near(ny, cy) && nx > x) ||
      (near(y, box.y) && near(x, cx) && near(nx, cx) && ny < y) ||
      (near(y, box.y + box.h) && near(x, cx) && near(nx, cx) && ny > y)
  }
  return points.length >= 2 && isOrtho(points) && valid(points[0], points[1], source) && valid(points[points.length - 1], points[points.length - 2], target)
}

/** Keep a relationship center on its polyline, including imported coordinates. */
export function diamondOnPath(points: number[][], preferred?: { x: number; y: number }): { x: number; y: number } {
  const first = points[0] || [0, 0]
  let best = { x: first[0], y: first[1] }
  let bestScore = Infinity
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i]
    const dx = bx - ax, dy = by - ay
    const length2 = dx * dx + dy * dy
    if (!length2) continue
    const t = preferred ? Math.max(0, Math.min(1, ((preferred.x - ax) * dx + (preferred.y - ay) * dy) / length2)) : 0.5
    const point = { x: ax + dx * t, y: ay + dy * t }
    const score = preferred ? Math.hypot(point.x - preferred.x, point.y - preferred.y) : -length2
    if (score < bestScore) { bestScore = score; best = point }
  }
  return best
}

export interface RouteOptions {
  rankRoutes?: import('./erRouteRank').RouteRanker
  /** Ordered fan paths still pass the same obstacle and port validation. */
  fanLines?: Map<string, number[][]>
  /**
   * 跳过基数标注的放置。布局评估只需要"路径 + 菱形落点"，
   * 而标注放置是这里最贵的一段（候选多、每条联系都要比较），跳过可大幅提速。
   */
  skipCards?: boolean
  /** Route between existing shape boxes without inventing relationship labels. */
  routeOnly?: boolean
  /** Chen relationship diamonds are obstacles to other relations. */
  avoidDiamonds?: boolean
  /**
   * 出口锚点沿边错开。默认 false（保持既有表示法的手感）。
   *
   * 引擎原本每条联系都从"边中点"引出 —— 一个实体只有 4 个候选锚点（四条边的中点）。
   * 枢纽表（连接度高的表）的多条联系因此全部共用同一个点，首段完全重叠。
   * 开启后按"该边上的第 k 条联系"沿边均分锚点，形成扇形引出。
   */
  spreadAnchors?: boolean
  /**
   * 把"与其他实体对的连线共线重叠"也计入代价。默认 false。
   *
   * 原本只有"同一对实体之间的多条联系"会被惩罚（`pairUsedSegs`），
   * 不同来源的两条线画在同一条线上没有任何代价 —— 实测出现两条线共线 427px。
   * 开启后跨实体对也会主动分道。
   */
  separateOverlaps?: boolean
  /**
   * 额外障碍：不作为连线端点、但连线必须绕开的矩形。
   *
   * "实体 + 字段环绕"表示法用它来登记每个实体的**字段扇区** —— 否则别的实体的连线
   * 会从字段椭圆中间穿过去。`owner` 是归属实体，每条联系会自动排除自己两端所属的障碍，
   * 这样实体自己的连线不会被自己的字段区挡住。
   */
  extraObstacles?: { id: string; owner: string; x: number; y: number; w: number; h: number }[]
}

export function routeRelations(boxesIn: ERBoxInput[], rels: ERRelationInput[], opts: RouteOptions = {}): ERRoutedRelation[] {
  const search = opts.avoidDiamonds || (opts.spreadAnchors && opts.separateOverlaps && !opts.skipCards)
  if ((!search && !opts.rankRoutes) || rels.length < 3 || rels.length > 30) return routeRelationsOnce(boxesIn, rels, opts)
  const boxes = new Map(boxesIn.map((box) => [box.id, box]))
  const distance = (relation: ERRelationInput) => {
    const a = boxes.get(relation.srcId), b = boxes.get(relation.tgtId)
    return a && b ? Math.abs(a.x + a.w / 2 - b.x - b.w / 2) + Math.abs(a.y + a.h / 2 - b.y - b.h / 2) : 0
  }
  const shortFirst = [...rels].sort((a, b) => distance(a) - distance(b))
  const orders = [shortFirst, [...shortFirst].reverse(), rels, [...rels].reverse()]
  if (opts.spreadAnchors) {
    // Reserve straight lanes before giving corner routes a choice of sides.
    const aligned = (r: ERRelationInput) => {
      const a = boxes.get(r.srcId), b = boxes.get(r.tgtId)
      return Number(a && b && (a.x + a.w / 2 === b.x + b.w / 2 || a.y + a.h / 2 === b.y + b.h / 2))
    }
    orders.push([...shortFirst].sort((a, b) => aligned(b) - aligned(a)))
  }
  const count = orders.length
  const candidates:ERRoutedRelation[][]=[]
  if (opts.rankRoutes) {
    const degree = new Map<string,number>()
    for (const r of rels) for (const id of [r.srcId,r.tgtId]) degree.set(id,(degree.get(id)??0)+1)
    const weight=(r:ERRelationInput)=>degree.get(r.srcId)!+degree.get(r.tgtId)!
    orders.push([...shortFirst].sort((a,b)=>weight(b)-weight(a)),[...shortFirst].sort((a,b)=>weight(a)-weight(b)))
  }
  let bestOrder = search ? orders[0] : rels, bestScore = Infinity
  for (const [index,order] of orders.entries()) {
    const routes = routeRelationsOnce(boxesIn, order, { ...opts, skipCards: true })
    if (opts.rankRoutes) candidates.push(routes)
    if (!search || index>=count) continue
    let score = (rels.length - routes.length) * 1e8
    const segments: OrthoSeg[] = []
    for (const route of routes) {
      const trimmed = opts.spreadAnchors ? route.points : trimPortStubs(route.points)
      score += sharedLen(trimmed, segments, opts.spreadAnchors ? 0.5 : 8) * 20
      score += route.points.slice(1).reduce((sum, point, i) => sum + Math.abs(point[0] - route.points[i][0]) + Math.abs(point[1] - route.points[i][1]), 0) * 0.15
      score += Math.max(0, route.points.length - 2) * 14
      const current = pathSegs(trimmed)
      for (const a of current) for (const b of segments) {
        if (a.h === b.h) continue
        const h = a.h ? a : b, v = a.h ? b : a
        if (v.k > h.a && v.k < h.b && h.k > v.a && h.k < v.b) score += 200
      }
      segments.push(...current)
    }
    if (score < bestScore) { bestScore = score; bestOrder = order }
  }
  if (opts.rankRoutes) {
    try {
      const selected=opts.rankRoutes(candidates,orders.indexOf(bestOrder),boxesIn)
      if (Number.isInteger(selected) && orders[selected]) bestOrder=orders[selected]
    } catch { /* Keep the exact rule-based order on prediction failure. */ }
  }
  return routeRelationsOnce(boxesIn, bestOrder, opts)
}

function routeRelationsOnce(boxesIn: ERBoxInput[], rels: ERRelationInput[], opts: RouteOptions): ERRoutedRelation[] {
  const boxes = boxesIn.map(toBox)
  if (boxes.length === 0) return []
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const extraRects: Rect[] = (opts.extraObstacles || []).map((o) => ({
    id: o.id, x: o.x - PAD_EXTRA, y: o.y - PAD_EXTRA, r: o.x + o.w + PAD_EXTRA, b: o.y + o.h + PAD_EXTRA,
  }))
  const extraDiaRects: Rect[] = (opts.extraObstacles || []).map((o) => ({
    id: o.id, x: o.x - PAD_EXTRA, y: o.y - PAD_EXTRA, r: o.x + o.w + PAD_EXTRA, b: o.y + o.h + PAD_EXTRA,
  }))
  const obstacles: Rect[] = [
    ...boxes.map((b) => ({ id: b.id, x: b.x - PAD, y: b.y - PAD, r: b.r + PAD, b: b.b + PAD })),
    ...extraRects,
  ]
  const diaObstacles: Rect[] = [
    ...boxes.map((b) => ({ id: b.id, x: b.x - PAD_DIA, y: b.y - PAD_DIA, r: b.r + PAD_DIA, b: b.b + PAD_DIA })),
    ...extraDiaRects,
  ]
  // 障碍命中用空间索引（结果与逐一遍历一致，见 buildRectIndex 注释）
  const obstacleIndex = buildRectIndex(obstacles)
  const solidIndex = buildRectIndex(boxes.map((box) => ({ id: box.id,
    x: box.x + 0.5, y: box.y + 0.5, r: box.r - 0.5, b: box.b - 0.5 })))
  // 已路由的连线片段：让后续连线主动避让（否则各走各的必然交叉）。用空间索引加速查询。
  const placedSegs = new PlacedSegIndex()

  const minX = Math.min(...boxes.map((b) => b.x))
  const maxX = Math.max(...boxes.map((b) => b.r))
  const minY = Math.min(...boxes.map((b) => b.y))
  const maxY = Math.max(...boxes.map((b) => b.b))
  const outerTop = minY - MARGIN
  const outerBottom = maxY + MARGIN
  const outerLeft = minX - MARGIN
  const outerRight = maxX + MARGIN

  const out: ERRoutedRelation[] = []
  const placedDiamonds: { x: number; y: number }[] = []
  const cardJobs: CardJob[] = []
  // 已启用的干线坐标（竖直干线记 x，水平干线记 y），用于鼓励复用、形成整齐的总线
  const usedX: number[] = []
  const usedY: number[] = []
  // 同一对实体（src->tgt）已用过的路径片段与车道序号：
  // 用于让"同一对实体之间的多条联系"错开成平行车道，而不是完全重叠。
  const pairUsedSegs = new Map<string, OrthoSeg[]>()
  const pairLane = new Map<string, number>()
  /** 跨实体对的已用片段（仅 separateOverlaps 时累积） */
  const globalSegs: OrthoSeg[] = []
  const separateOverlaps = !!opts.separateOverlaps
  // Only fixed midpoint ports require a short shared exit. Movable ports can
  // avoid sharing the first and last segments as well as the rest of the path.
  const comparablePath = (pts: number[][]) => opts.spreadAnchors ? pts : trimPortStubs(pts)

  /**
   * 出口锚点预排：同一实体、同一条边上的多条联系沿边均分。
   *
   * 侧别按"到目标的位移主导方向"判定（与候选生成里的 dir 判据一致），
   * 于是每条联系在源端、目标端各占一个"边槽位"。
   */
  const anchorSlot = new Map<string, { k: number; n: number }>()
  if (opts.spreadAnchors) {
    const use = new Map<string, { id: string; offset: number }[]>()
    for (const rel of rels) {
      const a = byId.get(rel.srcId)
      const b = byId.get(rel.tgtId)
      if (!a || !b || a.id === b.id) continue
      for (const [from, to] of [[a, b], [b, a]] as [Box, Box][]) {
        const dx = to.cx - from.cx
        const dy = to.cy - from.cy
        // 只在朝向对端的边排队，按对端坐标分配槽位，避免图的声明顺序造成交叉。
        const horizontal = Math.abs(dx) >= Math.abs(dy)
        const side = horizontal ? dx >= 0 ? 'R' : 'L' : dy >= 0 ? 'D' : 'U'
        const key = `${from.id}|${side}`
        const list = use.get(key) ?? []
        list.push({ id: rel.id, offset: horizontal ? dy : dx })
        use.set(key, list)
      }
    }
    for (const [key, slots] of use) {
      slots.sort((a,b) => a.offset - b.offset)
      slots.forEach(({id}, i) => anchorSlot.set(`${id}|${key}`, { k: i, n: slots.length }))
    }
  }

  for (const rel of rels) {
    const S = byId.get(rel.srcId)
    const T = byId.get(rel.tgtId)
    if (!S || !T) continue

    /**
     * 出口沿边错开的位移。同一实体同一条边上有 n 条联系时，第 k 条错开
     * (k - (n-1)/2) × step，即围绕边中点对称展开；单条联系（n ≤ 1）不偏移，保持原样。
     * step 不超过 30px，且保证最外侧不超出实体边长的一半。
     */
    const anchorOff = (side: 'L' | 'R' | 'D' | 'U', span: number, box = S) => {
      const slot = anchorSlot.get(`${rel.id}|${box.id}|${side}`)
      if (!slot || slot.n <= 1) return 0
      const step = Math.min(30, span / (slot.n + 1))
      return (slot.k - (slot.n - 1) / 2) * step
    }

    // 自反联系（source === target）：走自环，不再静默丢弃
    const selfRef = S.id === T.id
    const obs = new Set([S.id, T.id])
    // 额外障碍里，属于本联系两端的那些要排除掉（实体自己的字段区不该挡住自己的连线）
    if (opts.extraObstacles) {
      for (const o of opts.extraObstacles) if (o.owner !== S.id && o.owner !== T.id) obs.add(o.id)
    }

    // 同一对实体的第 n 条联系 → 第 n 条平行车道
    const pairKey = `${rel.srcId}->${rel.tgtId}`
    const usedSegs = pairUsedSegs.get(pairKey) || []
    const lane = pairLane.get(pairKey) || 0

    // 候选路径：横向与纵向两套方案一起评估，并鼓励复用已有干线
    interface Cand {
      pts: number[][]
      trunk?: { axis: 'x' | 'y'; coord: number }
      /** 策略优先级代价：外绕等"兜底"方案应排在直线/干线之后 */
      penalty?: number
      order?: number
    }
    const candidates: Cand[] = []
    const foreignSegments = placedSegs.all()
    const fan = opts.fanLines?.get(rel.id)
    if (fan) candidates.push({ pts: fan, penalty: -100 })

    if (selfRef) {
      for (const pts of selfLoopPaths(S, !!opts.spreadAnchors)) candidates.push({ pts })
    }

    // Opposite corners allow a single turn between perpendicular sides. Keep
    // both orientations available so an occupied side does not force a detour.
    if (opts.spreadAnchors && (S.r < T.x || T.r < S.x) && (S.b < T.y || T.b < S.y)) {
      const right = T.cx > S.cx, down = T.cy > S.cy
      const sx = S.cx + anchorOff(down ? 'D' : 'U', S.r - S.x)
      const sy = S.cy + anchorOff(right ? 'R' : 'L', S.b - S.y)
      const tx = T.cx + anchorOff(down ? 'U' : 'D', T.r - T.x, T)
      const ty = T.cy + anchorOff(right ? 'L' : 'R', T.b - T.y, T)
      candidates.push({ pts: [[right ? S.r : S.x, sy], [tx, sy], [tx, down ? T.y : T.b]] })
      candidates.push({ pts: [[sx, down ? S.b : S.y], [sx, ty], [right ? T.x : T.r, ty]] })
    }

    // —— 横向主导：出口在左右侧，干线为竖直 ——
    if (!selfRef) {
      const dir = T.cx - S.cx >= 0 ? 1 : -1
      const ty = T.cy + anchorOff(dir > 0 ? 'L' : 'R', T.b - T.y, T)
      const sy = S.cy + anchorOff(dir > 0 ? 'R' : 'L', S.b - S.y)
      const start: number[] = [dir > 0 ? S.r : S.x, sy]
      const end: number[] = [dir > 0 ? T.x : T.r, ty]
      // 源/目标已共线时，Z 型干线与"折向目标中心"都会退化成同一条直线，不再生成
      const collinear = sy === ty
      if (Math.abs(sy - ty) < (opts.spreadAnchors ? PORT_ALIGNMENT : 0.5)) {
        // A close pair of ports still needs one exact shared coordinate.
        const y = (sy + ty) / 2
        candidates.push({ pts: [[start[0], y], [end[0], y]] })
      }

      // 平行车道（置于绕行方案之前，同分时优先分道，而不是贴边绕过）
      if (lane > 0) {
        const j1 = dir > 0 ? S.r + LANE_STUB : S.x - LANE_STUB
        const j2 = dir > 0 ? T.x - LANE_STUB : T.r + LANE_STUB
        const okSpan = dir > 0 ? j2 - j1 > 8 : j1 - j2 > 8
        if (okSpan) {
          for (const off of LANE_OFFSETS) {
            candidates.push({
              pts: [start, [j1, sy], [j1, sy + off], [j2, sy + off], [j2, ty], end],
              trunk: { axis: 'x', coord: j1 },
            })
          }
        }
      }

      if (!collinear) {
        const ta = dir > 0 ? S.r + GAP : S.x - GAP
        const tb = dir > 0 ? T.x - 30 : T.r + 30
        const span = tb - ta
        if (dir > 0 ? span > 10 : span < -10) {
          for (let k = 1; k <= 6; k++) {
            const tx = ta + span * (k / 6)
            candidates.push({ pts: [start, [tx, sy], [tx, ty], end], trunk: { axis: 'x', coord: tx } })
          }
        }
      }

      // 走廊"层高"：spreadAnchors 时多给两层，让同一侧的多条联系分层走，
      // 否则它们会挤在同一条横线上（实测三条线共线 390px）。越外层代价略高，空着时优选最内层。
      const oxBase = dir > 0 ? S.r + GAP : S.x - GAP
      const oxStep = dir > 0 ? GAP : -GAP
      const oxList = opts.spreadAnchors ? [oxBase, oxBase + oxStep, oxBase + oxStep * 2] : [oxBase]
      for (let oi = 0; oi < oxList.length; oi++)
        for (const corr of [T.y - 46, T.b + 46, outerTop, outerBottom]) {
          const entY = corr < T.y ? T.y : T.b
          candidates.push({ pts: [start, [oxList[oi], sy], [oxList[oi], corr], [T.cx, corr], [T.cx, entY]], penalty: CORRIDOR_PENALTY + oi * 4 })
        }
      if (!collinear) candidates.push({ pts: [start, [end[0], sy], end] })
    }

    // —— 纵向主导：出口在上下侧，干线为水平 ——
    if (!selfRef) {
      const dir = T.cy - S.cy >= 0 ? 1 : -1
      const tx = T.cx + anchorOff(dir > 0 ? 'U' : 'D', T.r - T.x, T)
      const sx = S.cx + anchorOff(dir > 0 ? 'D' : 'U', S.r - S.x)
      const start: number[] = [sx, dir > 0 ? S.b : S.y]
      const end: number[] = [tx, dir > 0 ? T.y : T.b]
      const collinear = sx === tx
      if (Math.abs(sx - tx) < (opts.spreadAnchors ? PORT_ALIGNMENT : 0.5)) {
        // A close pair of ports still needs one exact shared coordinate.
        const x = (sx + tx) / 2
        candidates.push({ pts: [[x, start[1]], [x, end[1]]] })
      }

      if (lane > 0) {
        const j1 = dir > 0 ? S.b + LANE_STUB : S.y - LANE_STUB
        const j2 = dir > 0 ? T.y - LANE_STUB : T.b + LANE_STUB
        const okSpan = dir > 0 ? j2 - j1 > 8 : j1 - j2 > 8
        if (okSpan) {
          for (const off of LANE_OFFSETS) {
            candidates.push({
              pts: [start, [sx, j1], [sx + off, j1], [sx + off, j2], [tx, j2], end],
              trunk: { axis: 'y', coord: j1 },
            })
          }
        }
      }

      if (!collinear) {
        const ta = dir > 0 ? S.b + GAP : S.y - GAP
        const tb = dir > 0 ? T.y - 30 : T.b + 30
        const span = tb - ta
        if (dir > 0 ? span > 10 : span < -10) {
          for (let k = 1; k <= 6; k++) {
            const ty = ta + span * (k / 6)
            candidates.push({ pts: [start, [sx, ty], [tx, ty], end], trunk: { axis: 'y', coord: ty } })
          }
        }
      }

      const oyBase = dir > 0 ? S.b + GAP : S.y - GAP
      const oyStep = dir > 0 ? GAP : -GAP
      const oyList = opts.spreadAnchors ? [oyBase, oyBase + oyStep, oyBase + oyStep * 2] : [oyBase]
      for (let oi = 0; oi < oyList.length; oi++)
        for (const corr of [T.x - 46, T.r + 46, outerLeft, outerRight]) {
          const entX = corr < T.x ? T.x : T.r
          candidates.push({ pts: [start, [sx, oyList[oi]], [corr, oyList[oi]], [corr, T.cy], [entX, T.cy]], penalty: CORRIDOR_PENALTY + oi * 4 })
        }
      if (!collinear) candidates.push({ pts: [start, [sx, end[1]], end] })
    }

    // Centered ports need choices on every side. Splitting only the dominant
    // direction made unrelated relations share a long trunk or travel backward.
    if ((opts.avoidDiamonds || opts.routeOnly) && !opts.spreadAnchors && !selfRef) {
      const ports = (box: Box) => [
        { p: [box.x, box.cy], stub: [box.x - 24, box.cy] },
        { p: [box.r, box.cy], stub: [box.r + 24, box.cy] },
        { p: [box.cx, box.y], stub: [box.cx, box.y - 24] },
        { p: [box.cx, box.b], stub: [box.cx, box.b + 24] },
      ]
      const xs = [...new Set([S.cx, T.cx, (S.cx + T.cx) / 2, ...boxes.flatMap((box) => [box.x - 60, box.x - 36, box.r + 36, box.r + 60])])]
      const ys = [...new Set([S.cy, T.cy, (S.cy + T.cy) / 2, ...boxes.flatMap((box) => [box.y - 60, box.y - 36, box.b + 36, box.b + 60])])]
      // Port stubs preserve both endpoints through dedupe. Skip incompatible
      // pairs as a block while keeping the original index used to score ties.
      let order = candidates.length
      const targets = ports(T)
      for (const source of ports(S)) for (const target of targets) {
        if (!matchesSide(source.p, S, rel.sourceSide) || !matchesSide(target.p, T, rel.targetSide)) {
          order += 2 + xs.length + ys.length
          continue
        }
        const a = source.stub, b = target.stub
        candidates.push({ order: order++, pts: [source.p, a, [a[0], b[1]], b, target.p] })
        candidates.push({ order: order++, pts: [source.p, a, [b[0], a[1]], b, target.p] })
        for (const x of xs) candidates.push({ order: order++, pts: [source.p, a, [x, a[1]], [x, b[1]], b, target.p] })
        for (const y of ys) candidates.push({ order: order++, pts: [source.p, a, [a[0], y], [b[0], y], b, target.p] })
      }
    }

    // 选路：障碍最少 → 弯数最少 → 越靠前越优先 → 复用已有干线 → 避免与同对实体的既有折线重叠
    const endpointIndex = buildRectIndex([S, T].map((box) => ({ id: box.id, x: box.x + 0.5, y: box.y + 0.5, r: box.r - 0.5, b: box.b - 0.5 })))
    let chosen: number[][] | null = null
    let chosenTrunk: { axis: 'x' | 'y'; coord: number } | undefined
    const diamondIndex = buildRectIndex(opts.avoidDiamonds ? placedDiamonds.map((point, index) => ({
      id: `relationship-${index}`, x: point.x - DW / 2 - 6, y: point.y - DH / 2 - 6,
      r: point.x + DW / 2 + 6, b: point.y + DH / 2 + 6,
    })) : [])
    const validPorts = opts.spreadAnchors ? hasOrthogonalAnchors : hasCenteredAnchors
    let bestScore = Infinity
    for (let idx = 0; idx < candidates.length; idx++) {
      const c = candidates[idx]
      const pts = dedupe(c.pts)
      if (pts.length < 2 || !isOrtho(pts)) continue
      // Reversing along the previous segment creates a dangling spur, not a bend.
      if (pts.slice(2).some((point, i) => {
        const a = pts[i], b = pts[i + 1]
        return (b[0] - a[0]) * (point[0] - b[0]) + (b[1] - a[1]) * (point[1] - b[1]) < 0
      })) continue
      if (opts.avoidDiamonds && pts.length > 2 && pts.slice(1).some((point, i) => Math.abs(point[0] - pts[i][0]) + Math.abs(point[1] - pts[i][1]) < 14)) continue
      if (!validPorts(pts, byIdToInput(S), byIdToInput(T))) continue
      if (!matchesSide(pts[0], S, rel.sourceSide) || !matchesSide(pts[pts.length - 1], T, rel.targetSide)) continue
      const length = pts.slice(1).reduce((sum, point, i) => sum + Math.abs(point[0] - pts[i][0]) + Math.abs(point[1] - pts[i][1]), 0)
      const first = pts[0], next = pts[1], last = pts[pts.length - 1], previous = pts[pts.length - 2]
      const pointsAway = ((next[0] - first[0]) * (T.cx - S.cx) + (next[1] - first[1]) * (T.cy - S.cy) < 0 ? 80 : 0) +
        ((previous[0] - last[0]) * (S.cx - T.cx) + (previous[1] - last[1]) * (S.cy - T.cy) < 0 ? 80 : 0)
      const bends = pts.length - 2
      const orderCost = (c.order ?? idx) * (opts.spreadAnchors ? 0.5 : 0.001)
      // Other terms can only raise the score, apart from the optional 3-point
      // reuse bonus. Skip expensive overlap and crossing scans for losing paths.
      const bonus = separateOverlaps ? 0 : 3
      if (bends * 14 + length * 0.15 + pointsAway + orderCost - bonus + (c.penalty ?? 0) >= bestScore) continue
      const solidCost = solidIndex.count(pts, obs) * 1000000
      if (solidCost - bonus + (c.penalty ?? 0) >= bestScore) continue
      const hits = obstacleIndex.count(pts, obs) + diamondIndex.count(pts, new Set()) + endpointIndex.count(pts, new Set())
      let shared = 0
      const tk = c.trunk
      if (tk) {
        const pool = tk.axis === 'x' ? usedX : usedY
        if (pool.some((v) => Math.abs(v - tk.coord) <= 6)) shared = 1
      }
      const overlap = countShared(pts, usedSegs)
      const overlapGlobalLen = separateOverlaps ? sharedLen(comparablePath(pts), globalSegs, opts.routeOnly || opts.spreadAnchors ? 0.5 : 8) : 0
      let nearbyLength = 0
      if (c.pts !== fan && (opts.avoidDiamonds || opts.routeOnly)) for (const segment of pathSegs(trimPortStubs(pts))) {
        let nearby = 0
        for (const used of globalSegs) {
          if (segment.h !== used.h || Math.abs(segment.k - used.k) < 0.5 || Math.abs(segment.k - used.k) >= 16) continue
          nearby = Math.max(nearby, Math.min(segment.b, used.b) - Math.max(segment.a, used.a))
        }
        nearbyLength += Math.max(0, nearby)
      }
      const crossings = placedSegs.count(pts)
      const score =
        solidCost + hits * (opts.routeOnly ? 40 : 10000) + nearbyLength * 10 + bends * 14 + length * 0.15 + pointsAway + orderCost - (separateOverlaps ? 0 : shared * 3) +
        overlap * LANE_PENALTY + overlapGlobalLen * OVERLAP_LEN_WEIGHT * ((opts.avoidDiamonds || opts.routeOnly) ? 20 : 1) + crossings * CROSS_PENALTY +
        (c.penalty ?? 0)
      if (score < bestScore) {
        bestScore = score
        chosen = pts
        chosenTrunk = tk
      }
    }
    const pts = chosen
    if (!pts) continue
    if (chosenTrunk) {
      const pool = chosenTrunk.axis === 'x' ? usedX : usedY
      if (!pool.some((v) => Math.abs(v - chosenTrunk!.coord) <= 6)) pool.push(chosenTrunk.coord)
    }
    // 记录本对实体已用片段与车道序号，供后续同对联系避让
    pairUsedSegs.set(pairKey, [...usedSegs, ...pathSegs(pts)])
    if (separateOverlaps) globalSegs.push(...pathSegs(comparablePath(pts)))
    pairLane.set(pairKey, lane + 1)
    // 记为"已路由"，供后续连线避让
    placedSegs.add(segsOf(pts))

    if (opts.routeOnly) {
      out.push({ id: rel.id, label: rel.label, points: pts, diamond: diamondOnPath(pts), srcCardAt: null, tgtCardAt: null })
      continue
    }

    // ---- 菱形落点：跳过首段（公共脊线），优先末段 ----
    const segs: { x1: number; y1: number; x2: number; y2: number; len: number; i: number; horizontal: boolean }[] = []
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[i + 1]
      segs.push({
        x1, y1, x2, y2,
        len: Math.abs(x2 - x1) + Math.abs(y2 - y1),
        i,
        horizontal: Math.abs(y1 - y2) < 0.5,
      })
    }
    const lastIdx = segs.length - 1
    const lastLen = segs[lastIdx] ? segs[lastIdx].len : 0
    // 排序：末段（贴近目标，且长度足够）优先 → 中间段按长度 → 首段为共用脊线，最后兜底
    const pool = [...segs].sort((a, b) => {
      const rank = (s: { i: number; len: number }) =>
        s.i === lastIdx && lastLen >= 44 ? 0 : (s.i === 0 ? 2 : 1)
      const ra = rank(a)
      const rb = rank(b)
      if (ra !== rb) return ra - rb
      return b.len - a.len
    })

    let diamond: { x: number; y: number } | null = null
    for (const s of pool) {
      if (s.len < 24) continue
      for (const t of [0.5, 0.6, 0.4, 0.7, 0.3, 0.2, 0.15, 0.8]) {
        const x = s.x1 + (s.x2 - s.x1) * t
        const y = s.y1 + (s.y2 - s.y1) * t
        const bx = { x: x - DW / 2, y: y - DH / 2, r: x + DW / 2, b: y + DH / 2 }
        if (diaObstacles.some((o) => !(bx.r < o.x || bx.x > o.r || bx.b < o.y || bx.y > o.b))) continue
        if (opts.avoidDiamonds && foreignSegments.some((line) => line.h
          ? line.k > bx.y && line.k < bx.b && line.b > bx.x && line.a < bx.r
          : line.k > bx.x && line.k < bx.r && line.b > bx.y && line.a < bx.b)) continue
        if (placedDiamonds.some((p) => Math.abs(p.x - x) < DW + 6 && Math.abs(p.y - y) < DH + 6)) continue
        diamond = { x, y }
        break
      }
      if (diamond) break
    }
    if (!diamond) {
      // 兜底 1：全段重扫一遍，扩大 t 采样范围
      const wide = [0.5, 0.6, 0.4, 0.7, 0.3, 0.8, 0.2, 0.9, 0.1]
      for (const s of segs) {
        if (s.len < 20 || diamond) continue
        for (const t of wide) {
          const x = s.x1 + (s.x2 - s.x1) * t
          const y = s.y1 + (s.y2 - s.y1) * t
          const bx = { x: x - DW / 2, y: y - DH / 2, r: x + DW / 2, b: y + DH / 2 }
          if (diaObstacles.some((o) => !(bx.r < o.x || bx.x > o.r || bx.b < o.y || bx.y > o.b))) continue
        if (opts.avoidDiamonds && foreignSegments.some((line) => line.h
          ? line.k > bx.y && line.k < bx.b && line.b > bx.x && line.a < bx.r
          : line.k > bx.x && line.k < bx.r && line.b > bx.y && line.a < bx.b)) continue
          if (placedDiamonds.some((p) => Math.abs(p.x - x) < DW + 6 && Math.abs(p.y - y) < DH + 6)) continue
          diamond = { x, y }
          break
        }
      }
    }
    if (!diamond) {
      // 兜底 2【关键】：沿末段法线方向按菱形尺寸递增探测，保证落点唯一。
      // 旧实现这里把 pick 固定回 0.5，导致同一对实体的多条联系菱形完全重叠、标签互相遮盖。
      const ls = segs[segs.length - 1]
      const mx = (ls.x1 + ls.x2) / 2
      const my = (ls.y1 + ls.y2) / 2
      const horiz = Math.abs(ls.x2 - ls.x1) >= Math.abs(ls.y2 - ls.y1)
      const stepY = DH + 10
      const stepX = DW + 10
      // 探测半径要够大：长标签会让列很宽、主表周围十几个菱形互相竞争，
      // 只探 6 步（±396px）在极端情况下会探不到空位。
      outer: for (let k = 0; k <= 24; k++) {
        for (const sgn of k === 0 ? [0] : [1, -1]) {
          const x = horiz ? mx + sgn * stepX * k : mx
          const y = horiz ? my : my + sgn * stepY * k
          const bx = { x: x - DW / 2, y: y - DH / 2, r: x + DW / 2, b: y + DH / 2 }
          if (diaObstacles.some((o) => !(bx.r < o.x || bx.x > o.r || bx.b < o.y || bx.y > o.b))) continue
        if (opts.avoidDiamonds && foreignSegments.some((line) => line.h
          ? line.k > bx.y && line.k < bx.b && line.b > bx.x && line.a < bx.r
          : line.k > bx.x && line.k < bx.r && line.b > bx.y && line.a < bx.b)) continue
          if (placedDiamonds.some((p) => Math.abs(p.x - x) < DW + 6 && Math.abs(p.y - y) < DH + 6)) continue
          diamond = { x, y }
          break outer
        }
      }
      if (!diamond) {
        // 真的一处空位都没有（几乎不可能）：取"离所有已有菱形最远"的那个候选，而不是硬放回中点
        let best = { x: mx, y: my }
        let bestD = -1
        for (let k = 0; k <= 24; k++) {
          for (const sgn of k === 0 ? [0] : [1, -1]) {
            const x = horiz ? mx + sgn * (DW + 10) * k : mx
            const y = horiz ? my : my + sgn * (DH + 10) * k
            let d = Infinity
            for (const p of placedDiamonds) d = Math.min(d, Math.hypot(p.x - x, p.y - y))
            if (d > bestD) {
              bestD = d
              best = { x, y }
            }
          }
        }
        diamond = best
      }
    }
    diamond = diamondOnPath(pts, diamond)
    placedDiamonds.push(diamond)

    // 基数标注先登记，等所有路径与菱形都定好后再全局放置（见 placeAllCards）
    if (rel.srcCard) cardJobs.push({ relId: rel.id, end: 'src', text: rel.srcCard, pts, box: S })
    if (rel.tgtCard) cardJobs.push({ relId: rel.id, end: 'tgt', text: rel.tgtCard, pts: [...pts].reverse(), box: T })

    out.push({ id: rel.id, label: rel.label, points: pts, diamond, srcCardAt: null, tgtCardAt: null })
  }

  // ---- 全局放置基数标注（布局评估时可跳过）----
  if (!opts.skipCards) placeAllCards(cardJobs, obstacleIndex, placedDiamonds, placedSegs, out)

  return out
}

export interface LayoutScore {
  /** 折线总长 */
  len: number
  /** 折线之间的共线重叠总长（超过 20px 才算） */
  overlap: number
  /** 折线之间的交叉数 */
  cross: number
}

/**
 * 快速给一套布局打分：把盒子 + 联系跑一遍 `skipCards` 寻线，量出
 * 总线长 / 共线重叠 / 交叉数。
 *
 * 用途是"候选布局比选" —— 例如表格型要在"枢纽居中"和"按声明顺序铺开"之间选，
 * 用真实寻线结果比较比任何几何代理都准（代理看不出寻线引擎的贪心偏好）。
 * `skipCards` 让寻线只算路径、不摆标注，快很多。
 */
export function scoreLayout(boxes: ERBoxInput[], rels: ERRelationInput[], opts: RouteOptions = {}): LayoutScore {
  const routed = routeRelations(boxes, rels, { ...opts, skipCards: true })
  const segs: (OrthoSeg & { pi: number })[] = []
  let len = 0
  routed.forEach((r, pi) => {
    for (const s of pathSegs(r.points)) {
      len += s.b - s.a
      segs.push({ ...s, pi })
    }
  })
  let overlap = 0
  let cross = 0
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i]
      const b = segs[j]
      if (a.pi === b.pi) continue
      if (a.h === b.h) {
        const l = overlapLen(a, b)
        if (l > 20) overlap += l
      } else {
        const h = a.h ? a : b
        const v = a.h ? b : a
        if (v.k > h.a + 0.5 && v.k < h.b - 0.5 && h.k > v.a + 0.5 && h.k < v.b - 0.5) cross++
      }
    }
  }
  return { len, overlap, cross }
}

/** 待放置的基数标注 */
interface CardJob {
  relId: string
  end: 'src' | 'tgt'
  text: string
  /** 折线，方向一律"从所属实体向外" */
  pts: number[][]
  /** 所属实体盒（标注要贴着它、且在它外面） */
  box: Box
}

/** 标注文本的估算宽度（与渲染端 14px 字号一致） */
function cardTextWidth(text: string): number {
  let w = 0
  for (const ch of text) w += ch.charCodeAt(0) > 127 ? 14 : 8.4
  return w
}

/** 折线上距起点 dist 处的点与局部垂直方向 */
function pointAlong(pts: number[][], dist: number): { x: number; y: number; nx: number; ny: number } | null {
  let acc = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[i + 1]
    const L = Math.hypot(x2 - x1, y2 - y1)
    if (L < 0.5) continue
    if (acc + L >= dist) {
      const t = (dist - acc) / L
      const ux = (x2 - x1) / L
      const uy = (y2 - y1) / L
      return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, nx: -uy, ny: ux }
    }
    acc += L
  }
  return null
}

/**
 * 全局放置基数标注（1 / N / M / 0..N …）。
 *
 * 旧做法是"每条联系各自找个位置、撞了就往一个方向推 15px"，于是主表周围十几个标注
 * 会被整体推成一列，既远离自己的线、也分不清属于哪条联系。
 *
 * 现在的做法：
 *   · 候选点只沿**自己的折线**由近及远采样（16 → 245px），再沿线的法向小幅偏移；
 *   · 打分 = 与已放标注的距离 + 与菱形的距离 + 偏离本线的代价 + 离实体远近；
 *   · 先放"可选位置最少"的标注（受限者优先），避免最后无处可放；
 *   · 卡片文字带白色描边（渲染端已有），压到线上也仍可读。
 */
function placeAllCards(
  jobs: CardJob[],
  obstacleIndex: RectHitCounter,
  placedDiamonds: { x: number; y: number }[],
  placedSegs: PlacedSegIndex,
  out: ERRoutedRelation[],
): void {
  if (!jobs.length) return
  const along = [14, 22, 32, 45, 62]
  const offs = [-13, 13, -24, 24, -36, 36, 0]
  const placed: { x: number; y: number; w: number }[] = []
  const emptySet = new Set<string>()
  const placedSegList = placedSegs.all()

  const scoreOf = (x: number, y: number, w: number, offIdx: number, alongIdx: number): number | null => {
    const hw = w / 2 + 3
    const hh = 10
    // 压到实体？（把标注的小盒子当成退化的折线段查询，索引里已外扩 PAD=10，天然留出净空）
    if (obstacleIndex.count([[x - hw, y], [x + hw, y]], emptySet) > 0) return null
    let score = offIdx * 6 + alongIdx * 3
    for (const p of placed) {
      const dx = Math.abs(p.x - x)
      const dy = Math.abs(p.y - y)
      const needX = hw + p.w / 2 + 5
      const needY = 19
      if (dx < needX && dy < needY) {
        // 梯度罚分：越近罚得越多，鼓励把标注彼此拉开
        score += 300 + (needX - dx) * 14 + (needY - dy) * 9
      }
    }
    for (const d of placedDiamonds) {
      const dx = Math.abs(d.x - x)
      const dy = Math.abs(d.y - y)
      const needX = 28 + hw
      if (dx < needX && dy < 19) score += 240 + (needX - dx) * 10 + (19 - dy) * 7
    }
    // 压在其它联系线上：有白色描边，扣分但不禁止
    let onLine = 0
    for (const s of placedSegList) {
      if (s.h && Math.abs(s.k - y) < 7 && x + hw > s.a && x - hw < s.b) onLine++
      if (!s.h && Math.abs(s.k - x) < 7 && y + hh > s.a && y - hh < s.b) onLine++
    }
    score += Math.min(onLine, 4) * 12
    return score
  }

  // 受限者优先：先算每个标注有几个可用候选，少的先放
  const plans = jobs.map((job) => {
    const w = cardTextWidth(job.text)
    const cands: { x: number; y: number; offIdx: number; alongIdx: number; base: number }[] = []
    const sharesPort = jobs.some((other) => other !== job && other.pts.length > 1 && job.pts.length > 1 &&
      Math.abs(other.pts[0][0] - job.pts[0][0]) < 0.5 && Math.abs(other.pts[0][1] - job.pts[0][1]) < 0.5 &&
      (other.pts[1][0] - other.pts[0][0]) * (job.pts[1][0] - job.pts[0][0]) +
      (other.pts[1][1] - other.pts[0][1]) * (job.pts[1][1] - job.pts[0][1]) > 0)
    const distances = sharesPort ? [38, 48, 62, 80, 100] : along
    for (let ai = 0; ai < distances.length; ai++) {
      const p = pointAlong(job.pts, distances[ai])
      if (!p) break
      for (let oi = 0; oi < offs.length; oi++) {
        const o = offs[oi]
        cands.push({ x: p.x + p.nx * o, y: p.y + p.ny * o, offIdx: oi, alongIdx: ai, base: 0 })
      }
    }
    return { job, w, cands }
  })
  const order = plans
    .map((plan, i) => ({ i, n: plan.cands.length }))
    .sort((a, b) => a.n - b.n)
    .map((x) => x.i)

  const result = new Map<string, { src?: { x: number; y: number }; tgt?: { x: number; y: number } }>()
  for (const idx of order) {
    const { job, w, cands } = plans[idx]
    let best: { x: number; y: number } | null = null
    let bestScore = Infinity
    for (const c of cands) {
      const s = scoreOf(c.x, c.y, w, c.offIdx, c.alongIdx)
      if (s === null) continue
      if (s < bestScore) {
        bestScore = s
        best = { x: c.x, y: c.y }
      }
    }
    // 兜底：全部候选都不行时，用离实体最近的那个点
    if (!best && cands.length) best = { x: cands[0].x, y: cands[0].y }
    if (!best) continue
    placed.push({ x: best.x, y: best.y, w })
    const entry = result.get(job.relId) || {}
    if (job.end === 'src') entry.src = best
    else entry.tgt = best
    result.set(job.relId, entry)
  }

  for (const r of out) {
    const e = result.get(r.id)
    if (e?.src) r.srcCardAt = e.src
    if (e?.tgt) r.tgtCardAt = e.tgt
  }
}

/**
 * 从菱形节点 + 边集合解析出统一的联系列表；
 * 同时收集“显式折线”（手动覆盖）关系。
 */
export function collectERRelations(
  diamonds: { id: string; label: string }[],
  edges: { id: string; source: string; target: string; data?: Record<string, unknown> }[]
): { relations: ERRelationInput[]; manual: Map<string, number[][]> } {
  const relations: ERRelationInput[] = []
  const manual = new Map<string, number[][]>()

  // 由端点识别半边，避免导入的半边恰好也叫 e_<relId> 时被误认为完整连线。
  const ids = new Set(diamonds.map((dia) => dia.id))
  const incoming = new Map<string, typeof edges[number]>()
  const outgoing = new Map<string, typeof edges[number]>()
  const lines = new Map<string, typeof edges[number]>()
  for (const edge of edges) {
    if (ids.has(edge.target)) incoming.set(edge.target, edge)
    else if (ids.has(edge.source)) outgoing.set(edge.source, edge)
    else lines.set(edge.id, edge)
  }
  for (const [relId, dia] of indexErDiamonds(diamonds)) {
    const lineEdge = lines.get(`e_${relId}`)
    if (lineEdge) {
      const d = lineEdge.data || {}
      relations.push({
        id: relId,
        label: dia.label,
        srcId: lineEdge.source,
        tgtId: lineEdge.target,
        sourceRole: d.sourceRole as string | undefined,
        targetRole: d.targetRole as string | undefined,
        srcCard: (d.sourceCard as string) || '1',
        tgtCard: (d.targetCard as string) || 'N',
      })
      const line = d.line as number[][] | undefined
      if (Array.isArray(line) && line.length >= 2) manual.set(relId, line)
      continue
    }
    // 自动模式：实体 -> 菱形 -> 实体
    const inEdge = incoming.get(dia.id)
    const outEdge = outgoing.get(dia.id)
    if (inEdge && outEdge) {
      relations.push({
        id: relId,
        label: dia.label,
        srcId: inEdge.source,
        tgtId: outEdge.target,
        sourceRole: inEdge.data?.sourceRole as string | undefined,
        targetRole: outEdge.data?.targetRole as string | undefined,
        srcCard: (inEdge.data?.sourceCard as string) || '1',
        tgtCard: (outEdge.data?.targetCard as string) || 'N',
      })
    }
  }

  return { relations, manual }
}
