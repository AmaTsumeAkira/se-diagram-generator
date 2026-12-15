# ER layout engine selection

Selected: ELK.js layered layout, horizontal direction, orthogonal routing.

Compared the existing router, Dagre node placement plus the existing router, and ELK in horizontal and vertical directions. Fixtures were the built-in 12-entity / 8-relationship ER example and `fixtures/er-routing-stress.sql` (7 entities / 7 relationships, including self-reference, parallel foreign keys and a disconnected table).

Dagre remains useful for node placement, but its output still needs an independent orthogonal router. ELK can place relationship diamonds as actual graph nodes and jointly route both sides. Horizontal ELK gave a shorter diagram than vertical ELK in these fixtures. This is a visual selection, not a general performance benchmark or a guarantee of zero crossings.

Configuration:
- Two-pass layout: establish relative positions, then choose among all four fixed side midpoints per endpoint. Global left-to-right layout does not restrict ports to left/right.
- Separate port IDs per relationship, even when their coordinates coincide.
- Node spacing 64, edge spacing 22, edge-node spacing 24.
- Relationship diamonds participate in layout; cardinalities are positioned beside their corresponding diamonds.
- Browser code loads ELK on demand, caches source configurations and discards stale async results.
- Chen preview and image/draw.io export share the same computed geometry. Other ER notations retain their existing renderer.

Validation: `npx tsx api/er-elk-regression.ts` checks retained relationships, orthogonal segments, exact midpoint ports, cardinality coordinates and normalization without duplicate diamonds. API SVG integration is also checked. Dense diagrams may still have crossings or short shared sections at fixed midpoint ports.

## General candidate selection

The terminal-entity relocation postprocessor and the table-specific placement assertion have been removed. Current selection evaluates eight complete ELK layouts: RIGHT/DOWN combined with layered ports, nearest-side ports, congestion-balanced ports, and a consistent axis for both halves of a relationship. Every candidate recomputes all positions and routes; there are no post-layout table moves.

`measureErLayout` checks midpoint endpoints, orthogonal geometry, node overlap and paths through nodes, then scores crossings, shared length beyond port stubs, bends, total length and diagram area. Invalid candidates cannot win over valid ones. This is bounded heuristic search, not an exhaustive global optimum; a particular table is not guaranteed a particular position.

Regression fixtures now include chain, cycle, multi-hub, junction/disconnected, self-reference and parallel foreign keys. They verify generic geometry and unchanged input rather than named-table coordinates. A fixed ELK random seed keeps identical inputs reproducible. The search does not currently optimize movement relative to a previous layout.

## Self-reference and shared-trunk refinement

Self references use native ELK self-loop edges with reserved inline label space, instead of a two-node directed cycle. Their relationship diamonds are mapped back onto the loop geometry. Each complete candidate also receives an optional whole-graph routing pass against all entity and diamond boxes; the refined graph replaces the original only if it is valid and scores better. This does not move individual tables.

Quality checks now reject self-intersecting/retraced paths and self references returning to the same endpoint, and penalize short internal segments and tightly packed parallel lines. Shared-trunk penalties apply to the routing-only pass as well.

For the 7-table SQL fixture, the resulting selected layout has 0 detected node/route violations, 0 proper crossings, 0 shared length beyond port stubs, and 16 bends. The earlier rendered version had 92px shared length and 23 bends. These measurements describe this fixture, not a universal guarantee.

### 关系可读性修正

- 普通外键不再仅因列名匹配被引用表就推断“拥有”；无角色词或注释时保留“关联”，由用户编辑业务含义。补齐 recipient → 接收。
- 自关联独立保存两端角色，manager / supervisor / leader 标注上级、下属；未知角色保留字段来源。角色可在左侧编辑，数值基数仍单独保存。
- 增加整图中心对齐候选，统一重新寻线后评分；按连通分量打包，减少独立节点在图上方造成的空白。没有根据表名移动节点。
- 当前 SQL 测试图：0 交叉、0 长线重叠、12 次转弯（此前 16 次）。六类拓扑回归和 TypeScript 检查通过。

### 四周布局与可见几何评分（2026-10-25）

增加 ELK Stress 候选，在实体层面按图关系安排位置，再对全部实体统一进行网格占位和曼哈顿距离优化；联系菱形随后放置，同实体对的多个联系沿垂直方向分开。四个固定随机种子提供有界、可重复的候选。布局代码不读取业务名称。

寻线区分实际穿框和接近留白区，禁止原路折返，并约束联系两端使用不同菱形顶点；自关联单独约束两条相邻边的中点。评分忽略菱形遮盖的内部线段，防止把竖向联系误判成短碎线；端口附近的真实交叉仍计入评分。连通分量边界包含连线。

现有六类拓扑、寻线回归、类型检查及相关文件 lint 通过。测试图仍允许共用矩形中点附近的短引出段，不能把它描述为所有线段完全不重叠。

### 普通关系直线优先

实体网格优化现在对整张图评估普通关系的轴向对齐，并允许交换已占用的格子，避免多重关系先占用直线位置后把普通关系挤到对角。寻线先安排普通关系，实体端口朝向其关系菱形；自关联使用实体角落附近的小范围布线。横向、纵向实体边界到菱形边界的标准留白均为 52px（不同文字宽度会影响实际留白）。这些决策只依赖连接结构和节点尺寸。

同一份 7 表 SQL 样例的四条普通关系全部直连；自关联和两条收发关系保留折线。当前检测为 0 穿框、0 交叉、0 超出公共端口短段的重叠。六类结构回归、类型检查和相关 lint 已通过。对节点度数较高或有复杂环路的图，仍允许部分普通关系折弯，不保证任意图都能全部直连。
