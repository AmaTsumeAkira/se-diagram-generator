# 软件工程图生成器 · SE Diagram Generator

**仅限非商业使用，未经书面授权禁止商用。** 本项目按[非商业使用许可](LICENSE)提供源码。用户可以商用自己绘制的图、生成的 Word 文档等导出物。商业集成、付费部署、代绘服务和商业模型训练须另行取得书面授权。

在线软件工程图表绘制工具，支持**用例图、功能结构图、实体属性图、总体 ER 图、时序图、类图、活动图、部署图、程序流程图**九类图，可视化编辑，一键导出 PNG / SVG / draw.io / Visio。支持中英文切换。

## 在线访问

- **[lct.fromakira.cn](https://lct.fromakira.cn/)** （腾讯云 Pages）
- **[amatsumeakira.github.io/se-diagram-generator](https://amatsumeakira.github.io/se-diagram-generator/)** （GitHub Pages 备用）

## 功能特性

- **用例图** — 多角色火柴人 + 椭圆用例，正方形网格布局，箭头精准连接，椭圆按文字动态宽度
- **功能结构图** — 树状直角层级结构，根/模块/功能三色标签，模块外框包裹，竖排文字防溢出
- **程序流程图** — 从左侧拖入组件，拖动图形边缘的圆点连线，双击图形或连线编辑文字。把组件拖到连线上可插入一步，拉线到空白处可直接创建下一步。手机上点「组件」添加图形，点「连线」后依次选择起点、终点
- **实体属性图** — 椭圆极坐标系放射布局，多实体网格排列，等角度间距环绕
- **可视化编辑** — 双击编辑、拖拽排序、Tab 快速新建、Delete 快捷删除
- **项目与图纸** — 一个项目可保留多张同类型图纸，支持复制、重命名、最近使用和回收站。模板中心可新建单张图或整套示例项目
- **撤销/重做** — 每张图分别保留最近 100 次应用记录，刷新后重置。类图可编辑关系、方向、多重性与抽象标记
- **快速导入** — 支持 JSON、快速文本、Markdown、SQL 和常用 Mermaid 语法，确认前可核对受影响的图纸和解析警告
- **导出** — 全图、分图与批量 ZIP，支持可编辑图表、完整项目 JSON 和 SQL 生成 Word 三线表
- **本地保存** — 已应用的图纸保存在 IndexedDB，未应用的表单和输入文本保留在当前标签页
- **国际化** — 中文 / English 切换
- **本地 HTTP API** — 可直接提交图表 JSON、Mermaid 流程图或 SQL 建表语句，返回 PNG、SVG、draw.io、Visio 或可导入的 JSON。详见 [API 文档](api/README.md)。

## 本地运行

```bash
npm install
npm run dev
```

只需通过脚本生成文件时，安装依赖后单独运行 `npm run api` 即可。服务默认监听 [127.0.0.1:4711](http://127.0.0.1:4711/)。另开终端试用示例。

```bash
curl -fsS --json @api/examples/login.json http://127.0.0.1:4711/api/v1/render -o login.png
```

## 导入与恢复

首次打开会迁移原来保存在 localStorage 的九张图。数据库暂时不可用时尝试备用存储，恢复后将有差异的备份作为独立项目保留。原始数据损坏时请下载原件并导出可用图纸。项目数据仅保存在本浏览器，清理站点数据前请另存备份。

切换图纸或刷新时，可在同一标签页恢复未应用的输入。关闭标签页后不要依赖草稿恢复。导出时如有未应用的表单，可选择先应用或使用当前画布。完整项目 JSON 保存已应用的图纸，不含回收站、原始 SQL、输入草稿或 API 密钥。导入完整项目会新建项目。

JSON 支持导入全部或部分图表。每张图需要包含 `nodes` 和 `edges` 数组，两个空数组表示清空该图。纯文本导入只替换当前图，Markdown 只替换识别到的用例图、功能结构图和实体属性图。确认前可以检查每张图的节点数变化。

快速文本中，含空格的名称可用双引号包裹。Mermaid 文件可使用 `.mmd` 或 `.mermaid`，覆盖流程图、活动图、时序图、类图和部署图的常用语法。部分样式和高级语法无法转换，详见[导入说明](api/README.md)。

在「更多 → 批量导出」选择图纸、格式、起始编号和 PNG 倍率。附带的项目 JSON 仅包含选中图纸。勾选 SQL 原文或 Word 时使用当前标签页里的 SQL，可能与手工修改后的 ER 图不同。分图有多张时可一次下载 ZIP。

浏览器在本地保留最近一次成功备份的导入前数据。通过「更多 → 恢复导入前的图表」可以恢复受影响的图。重要修改仍建议单独导出 JSON。

同一浏览器打开多页时，自动保存按图合并不同页面的修改。如果同时改了同一张图，新写入的版本会保留在原处，当前页的冲突副本可在「更多」中下载。请在清理浏览器站点数据前导出需要的版本。

总体 ER 图可切换「仅本地解析」。该选择会在刷新后保留。使用 AI 解析时，输入会发送至设置中指定的接口。SQL 解析报错或 AI 输出未通过校验时，原图保持不变。合并 M:N 仅影响陈氏图的显示，切到表格型可以查看物理连接表。

本地解析先读取全部表和约束，再解析外键。引用的表或列缺失时，保留现有字段、跳过无效连线并给出警告。对未声明外键的字段，编辑器根据字段名、角色、主键和类型列出候选关系。勾选并点击「添加已选关系」后才会入图，支持撤销。修改 SQL 或表结构后需重新生成候选。

本地生成的关系按「被引用表 → 动词 → 外键所在表」阅读。命名会结合字段角色、表和列注释、表名以及多项字段特征。比如同一张请假单的 `applicant_id` 和 `approved_by` 分别生成「申请」与「审批」。可以用列注释 `COMMENT '关系：代签'` 指定业务动词。线索不足时显示「关联」，可在「关系」面板手动修改。陈氏图合并纯连接表时会单独命名，例如「学生 → 选修 → 课程」，数据库表名保持原样。

### 字段环绕与手动排版

切到「字段环绕」，每个实体和周围的字段椭圆组成一张实体属性图。字段以放射状直线连接实体，实体间用关系菱形和基数相连，允许斜线。主键带下划线，外键用虚线椭圆表示。

- 拖实体移动整组，拖字段或菱形单独调整位置。空白处拖动可平移，滚轮和双指可缩放。拖动中按 Esc 可取消。
- 松手后产生一条撤销记录。位置保存在浏览器和导出的 JSON 中，预览、图片、draw.io 和 Visio 共用相同的排版。手动放置允许重叠。
- 点击画布左下角「恢复自动布局」只清除字段环绕的手调位置，可以撤销。切换到其他表示法不会丢失手调结果。

可导入[用户与订单的手调示例](docs/fixtures/er-attribute-drag.json)，切换到「字段环绕」，点击「恢复自动布局」对比调整前后的效果。

陈氏、实体直连和表格型使用水平和垂直线段。陈氏图按连接关系排布，长链分列，多分支分散连接点，遇到障碍时用直角折线绕开。密集关系仍可能交叉。超大 PNG 会自动降低导出倍率，建议用 SVG 保留放大细节。

导入时保留原始坐标和有效的直角折线。陈氏图显示和导出时会修正旧图里的斜线。如果同组的孤立表分散在两侧，虚线框误包了其他表，编辑器会尝试重新排布，保留手动指定的连线和基数位置。选择「中心实体」后点击「应用修改」可以固定布局。点击「自动重排」会清除原有定位并应用当前编辑，可以撤销。

### 浏览器本地模型

「仅本地解析」下默认开启「本地模型」。浏览器用 JavaScript 执行推断，无需 API Key、独立服务器或 GPU。此模式不会上传 SQL，也不会拿用户的表结构训练。关闭开关后使用本地规则。试用时可以导入[园区报修 SQL](docs/fixtures/er-local-model.sql)，核对 10 条显式关系和 1 条待确认的复核关系。

- 命名优先采用显式注释和确定的业务规则。人员角色分类器根据字段名和注释补充动词。需要推断未声明的外键时，模型只在人员表唯一、键类型相符等条件下提出候选，仍需手动确认。权重按需从本站加载，格式错误、请求失败或超过 1.5 秒时使用规则，下次生成时可重试。
- 当模型给出的关系名与规则不同，关系编辑区可以逐条对照、改写或切回规则名称。未见过的业务词根仍可能误判，详见[独立评估与局限](docs/models/README.md#独立留出评估)。
- 陈氏图自动排版时，浏览器工作线程用排序模型筛选网格候选。先保留有效的规则布局，只有几何校验通过、综合评分更好且交叉和转折等指标没有变差时才采用新方案。模型不改表结构或关系。简单树、手动布局和字段环绕直接使用各自的几何算法。
- 自动布局超过 30 秒或中途停止时，优先保留已经通过几何检查的最佳候选并显示提示。没有合格候选时，网页使用原布局，HTTP API 超时返回 504。
- `npm run train:models` 使用项目词库、Codex 辅助编写的带标签角色样例和固定随机种子的合成外键图重新训练，生成两份权重和[版本清单](docs/models/manifest.json)。训练不读取用户数据。角色模型覆盖 45 种动作和一个拒识类别，排序模型学习比较同一张图的不同布局。
- `npm run verify:models` 在内存中重训，逐字节核对权重与清单，不会改写仓库文件。输入范围、训练参数、日志和版本恢复方法见[模型来源与训练档案](docs/models/README.md)。
- `npm run test:models` 检查业务角色、回退和不同种子的合成图。`npm run test:models:web` 和 `npm run test:er:drag` 分别验证生产构建的模型加载与拖动、导出、刷新恢复，需要 Python Playwright 和 Chromium、WebKit、Firefox。

### SQL 一键导出 Word 三线表

在「总体ER图 → 导入 SQL」粘贴建表语句，或选择、拖入 UTF-8 编码的 `.sql` 文件，点击「导出 Word 三线表」。可以先点「填入示例 SQL」试用。导出在浏览器本地完成，无需生成 ER 图或配置 AI，也不会修改当前画布。

每个 `CREATE TABLE` 的字段按声明顺序写入独立的可编辑表格，所有表合并成一份 `.docx`。表题包含编号和物理表名，优先使用表注释。表头为字段名、数据类型、键、可空、默认值、说明。主键和显式 `NOT NULL` 列标为不可空，未声明默认值显示为「—」，显式 `DEFAULT NULL` 显示为「NULL」。仅展示 SQL 中声明的关系，保留多对多中间表。跨页时重复表头。

一次可导出最多 500 张表、合计 10000 个字段。脚本可调用本地 [`POST /api/v1/sql/docx`](api/README.md#生成-word-三线表)。

## 本地检查

```bash
npm run lint
npm run typecheck:api
npm test
npm run build
```

浏览器回归会在独立端口启动 Vite，并在全新的 Chromium 会话里拦截 AI 请求。首次使用前安装 Python Playwright、Pillow 和 Chromium。

```bash
python3 -m pip install playwright pillow
python3 -m playwright install chromium
npm run test:browser
npm run test:seo
npm run test:visits
```

### 静态页面与搜索引擎抓取

`npm run build` 会在 `dist/` 生成首页、九种图表的独立 HTML、示例 SVG 和 [站点地图](https://lct.fromakira.cn/sitemap.xml)。[SQL 转 ER 图](https://lct.fromakira.cn/er-diagram/)和[程序流程图](https://lct.fromakira.cn/flowchart/)等页面无需运行 JavaScript 即可阅读指南和查看示例。启用 JavaScript 后会打开对应的编辑器。

发布时保留整个 `dist/` 目录结构，优先返回各子目录的 `index.html`。GitHub Pages 备用站的规范链接统一指向主站。修改指南内容和示例时编辑 `src/data/diagramGuides.ts`，重新构建后运行 `npm run test:seo` 检查两个部署路径、抓取规则、结构化数据、内部链接和编辑器导航。

首页使用 `index.html`，图表页共用 `src/diagram.html` 作为第二个 Vite 入口。保留这两个入口，让 EdgeOne 按多页站点处理未匹配的请求，并用 `public/404.html` 返回 HTTP 404。部署后运行 `npm run test:404` 核对主站的正常页面、无效地址和缺失资源。可在命令后追加 `-- https://amatsumeakira.github.io/se-diagram-generator/` 检查备用站。

### SQL 适配诊断

执行 `npm run audit:sql`，用浏览器打开 `.tmp-sql-audit/report.html`。需要 Python 3 自带的 SQLite 3.37 或更高版本。测试只在内存数据库执行内置样例，图表 API 使用临时本机端口，运行时不需要 AI 密钥或外部数据库。

报告分别列出三种常用方言的手工预期、SQLite 实际元数据、陈氏图的结构与布线、同一仓储系统不同建表顺序的效果。API 按物理表核对外键。图中的交叉、重叠、表名宽度和长链 PNG 导出另行统计。可对照 `.tmp-sql-audit/results.json` 比较修复前后的差异。使用 `npm run test:sql` 和 `npm run test:er-routing` 执行带断言的回归测试。

## 技术栈

React 19 + TypeScript + Vite + @xyflow/react + dagre + Tailwind CSS + i18next

## 访问统计

浏览器直接请求 [Vercount](https://www.vercount.one/) 的计数接口，显示全站浏览量、本页浏览量和独立访客数。沿用原来的站点域名、路径和访客标记。成功统计后在本站保存一年有效的访客标记 Cookie，并按页缓存计数。请求只提交站点和页面路径以及是否首次访问的标记，不提交查询参数、锚点、SQL、图表、API 密钥或 Cookie。网络服务会接收到请求 IP 等常规连接信息。统计失败不影响绘图，有缓存时标明「上次统计」。

测试时先构建，再运行 `npm run test:visits`。自动测试拦截计数请求，不增加线上访问量。安装相应浏览器后可用 `npm run test:visits -- chromium firefox webkit`。

## 版权与许可

- [非商业使用许可全文](LICENSE)适用于有权许可的项目代码、文档、训练样例与模型权重。修改版和再分发须保留许可及相关声明。项目公开可读，采用限制商业使用的源码可见许可。
- 用户自己的输入和导出物不受项目非商用条款限制。历史版本中已经有效授予的 MIT 等权利继续有效。旧版使用者应核对相应提交及第三方条款。
- [第三方许可与源码](THIRD_PARTY_NOTICES.md)独立适用。构建后 `npm run check:licenses` 核对已安装的生产依赖与许可文件。发布时保留 `dist/license/` 和 `dist/third-party-licenses.txt`。
- 如需商业授权，请在[项目主页](https://lct.fromakira.cn/)点击「联系作者」。项目维护者可查阅[软件著作权登记评估与贡献记录](docs/copyright.md)。

**Noncommercial use only.** Commercial use of the software, training materials or weights requires prior written authorization. Users may use and sell their own exported work. See the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
