# 软件工程图生成器第一轮缺陷审计

2026-12-17 · 本机 main 分支 b6f266c 加 8 个已有未提交文件 · macOS arm64 · Node 22.23.2 · npm 10.9.8

## 修复与复测

本轮 19 组已知问题包括 4 组 P0、12 组 P1 和 3 组 P2。修复前，针对已知问题设计的 36 项断言中有 28 项失败。本地修复后 27 项引擎断言和 9 项编辑器断言均通过。下文保留修复前的复现步骤，代码行号对应审计时版本。

| 范围 | 现在的处理方式 | 回归入口 |
| --- | --- | --- |
| U1、U2、U4、U6 | 只有默认模型地址使用开发代理。本地解析选择持久化。AI 和 SQL 通过校验后才更新图表。跨页按图合并，冲突时保留可下载副本。 | [提交与保存](../../api/editor-protection-regression.ts)、[浏览器检查](editor.py) |
| U3、U5、U7、U8 | 按原文保存字段草稿，自关联可编辑，独立项可显示与分图导出。PNG 读取完整图形坐标。 | [独立节点](../../api/unlinked-regression.ts)、[浏览器检查](editor.py) |
| S1–S3、R1 | 实体与外键完整保存，仅在陈氏视图折叠可合并的连接表。区分 SQL 代码、注释和字符串，显式 schema 只做限定名匹配，保留实际联系 ID。 | [SQL 与 HTTP](../../api/sql-regression.ts) |
| R2、X1、X2、G1–G4 | ER 从共享场景生成文件。修复主外键样式、消息和关系类型、多重性、自关联、并行控制、成员可见性及结构树重叠。 | [几何与语义](../../api/layout-regression.ts)、[Visio 页面](../../api/visio-regression.ts) |

### 总体 ER 图的陈氏布局

[自动布局](../../src/utils/erCompactLayout.ts)先把图拆成连通分量。链按中心线依次排列，单中心的分支分布在实体上下两排和左右两侧，多层树按子树分配位置。按邻表顺序分配接入点，优先用水平或垂直直线连通，分支较多时在不同高度直角转弯。菱形位于最长线段中点。节点、联系、基数、组框和组标题参与碰撞检查，必要时放大间距。遇到环、自关联、平行外键、超过 12 个直接分支、图中超过 120 个实体或无法安全放置时，继续使用 ELK 与正交寻线。混合图中某个连通分量不满足条件时，整张图统一使用后者。

旧示例保留 8 条联系，新示例保留 9 条联系。[兼容判断](../../src/data/erPresetPlacement.ts)只识别未调整的预设位置，布局算法不读取业务表名。手工坐标和有效正交折线默认保留。渲染时会重新计算带斜线的路径。用户可以点击「自动重排」清除固定位置并立即应用当前编辑，可撤销。[专项回归](../../api/radial-regression.ts)覆盖两版示例、不同 ID 与顺序、3 至 12 个分支、链、多层树、手工布局保护和 SQL 导入。[四种表示法测试](../../api/er-orthogonal-regression.ts)逐段检查关系线与字段线。[导出测试](../../api/er-orthogonal-export.ts)验证陈氏图的 JSON、SVG、draw.io 和 Visio 路径。

### 架构和工程

- 编辑面板、各图转换函数与自动保存分离，九类默认图执行应用、保存、重载、再次应用的往返检查。ER 的场景模型按图层传递路径、形状和文字。draw.io 与 Visio 可直接读取几何和样式。
- [API](../../api/README.md) 的陈氏布局搜索由有界工作线程执行，JSON 可通过 `layout: false` 跳过布局。一次本机采样中，三个七表请求并发时的 30 次健康检查均成功，最慢为 3.2 ms。这是本机单次观测，不作为服务时延保证。
- 已加入 PR 校验，发布权限限定到部署任务。浏览器检查额外验证仅本地模式零 AI 请求，并逐项下载九类图的 PNG、SVG、draw.io 和 Visio，共 36 个文件。三组数据和四种 ER 表示法另做了 12 次浏览器 PNG 导出。
- AI 使用拦截的模拟响应，未发送真实密钥或业务数据。Visio 使用 XML 断言与 LibreOffice 转换检查，draw.io 使用 XML 检查。未运行 Windows 原生 Visio、draw.io 桌面客户端或远端 GitHub Actions。

## 以下为修复前的审计记录

## 验证范围

- 现有 `npm test`、`npm run lint`、`npm run typecheck:api`、`npm run build` 和 `git diff --check` 均通过。生产包在本地子路径下打开九类默认图，陈氏示例的两个 Worker 资源都返回 200。外部统计请求被测试环境主动拦截。
- [引擎检查](engine.mjs) 27 项，8 项对照通过，19 项失败。[浏览器检查](editor.py) 9 项，9 项失败。共 36 个针对已怀疑问题设计的断言，28 个失败，按根因与修复位置归为 19 组。此比例不能用于估算项目整体缺陷率。
- 按风险分级。P0 先处理错误外发风险与意外覆盖。P1 处理信息丢失、错误建模、不可用的输出。P2 处理有限场景下的可用性问题。
- 文件位置与行号以本轮开始时的源码为准。未连接真实 AI 服务，未用真实密钥，未打开用户正在编辑的页面。Visio 以解包后的 `visio/pages/page1.xml` 为准，draw.io 以 XML 为准，未进行原生应用视觉验收。

## P0　优先保护数据

| 编号 | 复现与实际结果 | 代码位置及修复验收 |
|---|---|---|
| U1 | 开发页设置自定义 AI 地址及测试密钥后生成 ER 图。浏览器尝试向本机 `/api/ai/zen/go/v1/chat/completions` 提交带 Bearer 和 SQL 的请求，Vite 将该路径固定代理到 opencode.ai。请求在浏览器中已拦截。类图共用地址函数。关闭「AI 布局」仍会请求模型。 | [aiService.ts 17–21、81–88、187–194](../../src/utils/aiService.ts#L17)、[vite.config.ts 21–25](../../vite.config.ts#L21)、[NodeEditor 2222–2229](../../src/components/panels/NodeEditor.tsx#L2222)。仅默认服务走默认代理。自定义目标不通时直接报错，禁止静默改发。提供明确的本地解析模式，断言本地模式零 AI 请求。 |
| U2 | 让模型返回合法 JSON `{}`。缺失的实体和联系被补成空数组，员工图被清空，刷新仍为空。 | [aiService 99–119](../../src/utils/aiService.ts#L99)、[NodeEditor 2246–2252](../../src/components/panels/NodeEditor.tsx#L2246)。AI 输出先验证结构、实体数量、ID 唯一性和引用完整性。失败时保留旧图并说明原因。只有用户明确清空的操作才能提交空图。 |
| U4 | 输入 `CREATE TABLE users(id INT PRIMARY KEY); CREATE TABLE orders(id INT;`。解析器指出第二张表括号未闭合，页面仍自动保存唯一成功的 users，原图被替换。API 会拒绝同一输入。 | [NodeEditor 2257–2265、2294–2297](../../src/components/panels/NodeEditor.tsx#L2257)、[engine 46–50](../../api/engine.ts#L46)。出现解析错误就停止自动提交。若允许部分导入，先列出跳过的表，再由用户确认。 |
| U6 | A 页编辑流程步骤并等自动保存，B 页打开同一站点并保存更新，A 未再编辑直接离开。存储从 version_b 回变为 version_a，旧页覆盖了整套配置。 | [App 468–484](../../src/App.tsx#L468)。定时保存成功后清除待写标记，pagehide 只提交待写内容。另加版本比较和跨标签页冲突检测，独立图表可按变更集合并，同图冲突保留两版。 |

U2、U4 的直接覆盖路径由当前未提交的自动应用改动引入。即使暂时撤掉自动应用，仍需阻止无效草稿经「应用修改」写入。U1 仅证明目标选择错误，未证明历史上已有密钥或数据发出。

## 编辑器、SQL 和 ER

| 编号 | 级别 | 复现与结果 | 代码位置及建议 |
|---|---|---|---|
| U3 | P1 | 清空实体字段框，逐键输入 `user_id INT PK`、回车、`email VARCHAR(64)`。落盘只有名为 `user_idINTPKemailVARCHAR(64)` 的一列。一次性粘贴会漏测此问题。 | [NodeEditor 2525–2533](../../src/components/panels/NodeEditor.tsx#L2525)、[erFields 9–16](../../src/utils/erFields.ts#L9)。保留原始文本草稿，提交时解析，外部配置或撤销时重置。 |
| U5 | P2 | 只有 employees 一张表，manager_id 引用本表。画布显示上级和下属，左侧关系输入框为 0 个。 | [NodeEditor 2541](../../src/components/panels/NodeEditor.tsx#L2541)。按已有关系渲染列表，单独处理新增关系所需条件。 |
| U7 | P1 | 导入 1 个角色、1 个已关联用例、1 个独立用例。没有编辑就点「应用修改」，节点从 3 变 2。 | [App 60–98](../../src/App.tsx#L60)、[NodeEditor 207–218](../../src/components/panels/NodeEditor.tsx#L207)。导入时明确拒绝不支持的结构，或完整保存未关联项。无编辑往返时保留节点与边。 |
| S1 | P1 | 网页默认合并 M:N。连接表 ab 引用 a 和缺失的 b，仍折叠出指向 b 的边。生成配置无法再通过导入校验，浏览器刷新回退默认图。父表齐全但 events 用复合外键引用 ab 时，合并后只剩 a 和 b 的关系，events 断开。API 保留连接表。 | [sqlParser 688–723](../../src/utils/sqlParser.ts#L688)、[App 435–449](../../src/App.tsx#L435)。完整模型保留实体与所有外键。只有两端都在且连接表没有被其他表引用时才允许折叠。把折叠改为显示选项，表格视图保留物理表。 |
| S2 | P1 | 行注释中的 CREATE TABLE 生成假表，块注释内的 ALTER TABLE 生成假外键，列的 `COMMENT 'not unique'` 令外键从 1:N 变为 1:1。 | [sqlParser 389–395、471、559](../../src/utils/sqlParser.ts#L389)。解析前区分 SQL 代码、注释、引号内容和标识符。注释可用于命名，不参与约束判断。 |
| S3 | P1 | 只有 shop.users 和 audit.events，后者显式引用未提供的 auth.users。系统错误地关联了 shop.users。 | [sqlParser 540–545](../../src/utils/sqlParser.ts#L540)。带 schema 的引用只做限定名匹配，未找到时报告未解析引用。 |
| R1 | P1 | 按 API 目录手写 user → owns → order，其中 owns 是 erDiamond，无坐标。默认陈氏返回 HTTP 500。改成 dia_owns 并同步端点后恢复。 | [erLayoutSearch 237–247](../../src/utils/erLayoutSearch.ts#L237)、[catalog 108](../../api/catalog.ts#L108)。传递真实联系 ID 映射，避免从边名拼接菱形 ID。对任意合法 ID 运行四种表示法测试。 |
| R2 | P1 | 同一字段环绕图移除全部 PK 和 FK 标志后 SVG 改变，draw.io 与 Visio 页面 XML 分别和修改前完全相同。 | [erScene 17–30](../../src/utils/erScene.ts#L17)、[drawioExport 767–780](../../src/utils/drawioExport.ts#L767)、[visioExport 883–895](../../src/utils/visioExport.ts#L883)。显式传递主键下划线和外键虚线。验证格式之间的主外键标记数量。 |

## 绘图与导出

| 编号 | 级别 | 复现与结果 | 代码位置及建议 |
|---|---|---|---|
| U8 | P1 | 1276×889 窗口向左平移画布 690 px，再导出全图 PNG。用例图非白内容宽度从 1322 降为 138 px，实体属性图从 1324 降为 138 px。PNG 文件本身格式正常。 | [ExportModal 106–128](../../src/components/panels/ExportModal.tsx#L106)。当前先截可见区域，再裁剪。按全图边界离屏渲染，或让 PNG 与 SVG 共享布局。比较平移缩放前后实际图形，不只比较文件宽高。 |
| X1 | P1 | 从目录示例出发，活动图条件 Approved 改 Rejected，类图继承改组合，时序图同步改返回。三组 SVG 和 draw.io 各自改变，三组 Visio 页面 XML 各自完全相同。 | [visioExport 557–560、721–749](../../src/utils/visioExport.ts#L557)。为 guard、relationType、messageType 建立明确映射。验证条件文字、端点装饰和虚实线。 |
| X2 | P1 | 类图目录支持的两端多重性 `1..7`、`3..*` 在 JSON 中存在，SVG、draw.io 和 Visio 均不显示。 | [catalog 173–178](../../api/catalog.ts#L173)、[App 340–348](../../src/App.tsx#L340)、[svgExport 420–465](../../src/utils/svgExport.ts#L420)。编辑状态、序列化和输出端都保留两端多重性，输出时靠近对应端点。 |
| G1 | P1 | 四层结构树 root → branch → a、b，各有两个子节点。ab 与 ba 同在 (85,285)，重叠为一个框。 | [layout 215–245](../../src/utils/layout.ts#L215)。逐层为子树预留完整宽度，验证所有同层矩形两两分离。 |
| G2 | P1 | User 类自关联在 SVG 输出起终点相同的 (190,103) 零长线。 | [svgExport 251–255、426、459](../../src/utils/svgExport.ts#L251)。自边单独生成回环，并把回环和标签计入整体边界。 |
| G3 | P2 | 并行活动图把 fork 改为普通 action，SVG 完全相同。API 目录列出的 fork 和 join 没有专用画法。 | [catalog 188–200](../../api/catalog.ts#L188)、[svgExport 2567–2577](../../src/utils/svgExport.ts#L2567)。补齐分叉、汇合符号和编辑器选项，或者明确限制支持范围。 |
| G4 | P2 | Mermaid 类成员 `- name: String` 与 `+ login()` 导入后变成 `name: String` 与 `login()`，可见性丢失。 | [mermaidUml 210–219、232–238](../../src/utils/mermaidUml.ts#L210)。保存原标记或把可见性拆成独立字段，覆盖块内和独立成员行。 |

## 架构与工程判断

### 1. 让每种输入经过相同的提交检查

文件导入会经过 `parseConfigPatch`，普通编辑的 [handleApply](../../src/App.tsx#L501) 直接调用 `parseDiagram`，SQL 和 AI 还在面板内部组装配置。保存时能写进去的内容，在下次读取时可能被拒绝。U2、U4、S1 可以共用一个修复入口。

建议把输入分为草稿、候选配置、已提交配置三步。由各解析器返回候选与诊断，统一验证必需字段、重复 ID、边端点和图类型约束。成功后才写撤销历史、更新画布并保存。对于 UI 不支持的字段，转换时保留原始值或明确提示。为每类图建立「导入 → 不编辑直接应用 → 序列化 → 刷新」的语义等价测试。

### 2. 统一表达图表语义与几何

[exportDiagram](../../src/utils/exportDiagram.ts) 主要负责选函数。当前用例图与实体属性图的网页 PNG 使用 DOM 截图，其他七类由 SVG 转图，API PNG 使用 resvg。Visio 有通用布局，陈氏 draw.io 另算实体尺寸和连线，部分格式又从 SVG 反向提取几何。比如陈氏 SVG 实体高 44，draw.io 为 46，已保存的中点锚点可能因此被判定为无效。

建议先在 ER 图试行共享场景模型。实体、关系和字段保留原始 ID、主外键和两端角色，布局输出矩形、路径、锚点、文字及样式。SVG、draw.io、Visio 分别消费这份结果。优先修复 R2、X1，随后再替换基于正则读取 SVG 的路径。画布平移和放大仅改变查看方式。

### 3. 分离耗时布局与 HTTP 请求处理

浏览器已有 [Worker 和超时控制](../../src/hooks/useErElkLayout.ts#L8)，Node 端在 [render](../../api/engine.ts#L69) 内等待同一套多候选搜索，连 JSON 导出也会布局。使用仓库 7 表 [SQL 样本](../fixtures/er-routing-stress.sql)，同一 Node 进程交替调用两种表示法的 JSON 渲染各三次。陈氏耗时 1068、584、546 ms，表格型 1.1、0.8、0.5 ms。首轮含模块加载。5 ms 定时器在三次陈氏渲染期间的最大采样间隔分别约 199、37、33 ms。两者生成的 JSON 包含不同布局数据，测量只反映该样本的计算成本，不能外推为服务吞吐率。

建议把仅转换数据和需要布局的请求区分开，保留当前返回格式的兼容性。为复杂图增加任务时限、队列长度和事件循环延迟指标，按实测负载决定是否引入有界 Worker 池。压测时同时观察小图及健康检查延迟。

### 4. 工程维护和发布

- 从 `src/main.tsx`、`api/server.ts` 出发，用 TypeScript 依赖预扫描追踪相对导入、动态导入和 Worker 入口。76 个 src 下的 TS/TSX 文件中有 23 个、约 1507 行未从这两个入口触达，包括 `src/utils/visio/`、部分旧节点、`layoutManager.ts` 和模板模块。实际调用的导出实现是 `src/utils/visioExport.ts`。清理前核实测试、文档及独立调用，不把静态扫描结果直接当作删除清单。
- [NodeEditor](../../src/components/panels/NodeEditor.tsx) 2642 行，[svgExport](../../src/utils/svgExport.ts) 2602 行，[App](../../src/App.tsx) 902 行。面板混合了表单、AI 请求、输入转换和业务规则，工具层还通过类型导入依赖面板。先提取各图的输入输出类型与双向转换，保持调用接口，再分离面板与布局。仅按文件行数拆分无法防止语义丢失。
- [现有自检](../../api/selftest.ts#L127) 对九类通用样例主要检查 SVG 外壳和 ZIP 签名，另有专门的 ER、流程布局等断言。对每个关键字段只变更一个值并比较渲染结果，能直接发现本轮 X1 和 R2 的问题。修复后将检查转成稳定的语义断言，逐步纳入 `npm test`。
- [部署流程](../../.github/workflows/deploy.yml#L3) 在 main 推送和手动触发时检查。建议单独增加 PR 校验，运行类型检查、单元测试、构建以及隔离浏览器的导入、编辑、刷新和导出检查。部署权限仅给发布任务。本轮没有在 GitHub Actions 的 Linux / Node 20 环境重新执行。

## 建议的修复顺序

1. 修复 U1 的目标选择和 U2、U4 的提交校验，修复 U6 的跨页保存。依次验证错误输入、关闭旧页、重新加载后原始配置仍在。
2. 修复 U3、U5、U7 和 S1–S3，保证键入、粘贴、重载、切换表示法均不破坏模型。R1 可单独修复并附 HTTP 回归测试。
3. 先处理 U8 和 X1 的错误输出，再依次处理 R2、X2、G1–G4。新增每个导出器的字段保真与图形边界断言。
4. 在测试保护下逐个替换重复转换和布局，持续记录渲染耗时及打包体积。

## 重跑

从项目根目录执行。引擎脚本直接加载工作区代码，无需启动 API。浏览器检查依赖 Python Playwright、Chromium 和 Pillow，在新建的隔离会话运行，拦截 AI 请求。四张对照 PNG 写入被 Git 忽略的 `.tmp-audit-20261217/`。

```sh
npm run lint
npm run typecheck:api
npm test
npm run build
npm run test:browser
```

单独重跑原 27 项引擎检查可用 `npm run test:audit`。浏览器脚本由 `npm run test:browser` 自行启动和关闭 Vite。也可以先启动本地开发页，在另一终端运行 `python3 docs/audit-2026-12-17/editor.py`，默认访问 127.0.0.1:5173。
