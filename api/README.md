# 本地图表 HTTP API

API 实现和部署适用[项目非商用许可](../LICENSE)。未经书面授权禁止商业集成、收费调用或代绘服务。用户可以商用自己生成的图和文档。

在项目根目录执行 `npm ci` 安装依赖，再运行 `npm run api`。默认地址为 [http://127.0.0.1:4711/](http://127.0.0.1:4711/)。可用 `DIAGRAM_API_PORT=4800 npm run api` 更换端口。前台运行时按 Ctrl+C 停止。

只监听本机回环地址，无需浏览器或 AI 密钥。每次请求独立生成文件，服务不读写编辑器状态，也不替调用方保存文件。建议使用本机脚本调用。网页跨域访问默认关闭。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | [/health](http://127.0.0.1:4711/health) | 健康检查 |
| GET | [/api/v1/catalog](http://127.0.0.1:4711/api/v1/catalog) | 九类图的字段、示例和 ER 表示法 |
| GET | `/api/v1/examples/{type}.{format}` | 直接查看 [流程图 PNG](http://127.0.0.1:4711/api/v1/examples/flowchart.png) 或 [ER 表格 SVG](http://127.0.0.1:4711/api/v1/examples/er.svg?notation=table) |
| POST | `/api/v1/render` | 接收 application/json，响应体直接返回文件 |
| POST | `/api/v1/er/inspect` | 接收含 `sql` 的 JSON，返回表名、显式关系、候选关系及警告 |
| POST | `/api/v1/sql/docx` | 将 SQL 建表语句导出为可编辑的 Word 三线表 |

## 生成 Word 三线表

一次提交多条建表语句，每张数据表生成一个三线表，合并下载为一个 `.docx` 文件。

```sh
curl -fsS http://127.0.0.1:4711/api/v1/sql/docx -o schema.docx --json '{
  "sql":"CREATE TABLE users(id INT PRIMARY KEY, name VARCHAR(80) NOT NULL); CREATE TABLE orders(id INT PRIMARY KEY, user_id INT REFERENCES users(id), amount DECIMAL(10,2) DEFAULT 0);"
}'
```

`sql` 为必填字符串。`language` 控制表题和表头语言，默认 `zh`，英文传 `en`。接口仅在本地解析表结构，不执行 SQL。请求体上限为 2 MiB，最多 500 张表、合计 10000 个字段。无有效建表语句或超限时返回 HTTP 400 和含 `error` 的 JSON。生成成功时直接返回 Word 文件，解析警告见响应头 `X-Diagram-Warning-Count` 和 `X-Diagram-Warning`，后者可用 `decodeURIComponent` 解码。

## 生成图片

在项目根目录运行下列命令。示例请求分别见 [login.json](examples/login.json) 和 [orders.json](examples/orders.json)。

```sh
curl -fsS --json @api/examples/login.json http://127.0.0.1:4711/api/v1/render -o login.png
curl -fsS --json @api/examples/orders.json http://127.0.0.1:4711/api/v1/render -o orders.png
```

也可以直接提交节点和连线。

```sh
curl -fsS http://127.0.0.1:4711/api/v1/render -o usecase.svg --json '{
  "type":"usecase",
  "format":"svg",
  "nodes":[{"id":"a","type":"actor","label":"用户"},{"id":"u","type":"usecase","label":"登录"}],
  "edges":[{"source":"a","target":"u"}]
}'
```

## 输入和返回值

每次请求选择一种输入。

- `type`、`nodes`、`edges` 适用于全部九类图。节点的 `id` 在图内唯一，连线的 `source` 和 `target` 指向已有节点。可直接使用目录中的 `example`。
- `mermaid` 接收编辑器支持的 Mermaid 流程图子集，默认生成 `flowchart`，也可指定 `type: "activity"`。支持方框、判断、起止、链式箭头及分支标签，使用项目自身布局。复杂样式和子图可能被忽略。
- `sql` 接收 CREATE TABLE、常见的 ALTER TABLE ADD 约束与 CREATE UNIQUE INDEX 语句，自动生成 `er`，保留连接表。解析在本地完成，不会连接数据库、执行 SQL 或模拟完整迁移历史。外键的表或列缺失时会保留已有字段并跳过该连线，响应头 `X-Diagram-Warning-Count` 返回警告总数，`X-Diagram-Warning` 返回第一条警告的前 256 个字符，可使用 `decodeURIComponent` 解码。

可选参数如下。

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| layout | true | 仅 JSON 输出可指定。传 false 跳过陈氏自动布局，直接返回可导入的图数据。 |
| format | png | png、svg、drawio、vsdx、json。json 返回可在网页编辑器导入的单图配置包 |
| scale | 2 | PNG 缩放倍数，范围 0.5 至 4 |
| notation | chen | ER 支持 chen 陈氏、entity 实体直连、attribute 字段环绕、table 表格型 |
| acceptedRelationships | [] | 仅用于 SQL 输入。填入已确认的候选 ID 数组，未选中的候选不会入图 |

请求体最多 2 MiB，节点 1 至 500 个，边最多 1000 条。PNG 单边最多 16384 像素，总像素不超过 3200 万。超限时自动下调倍率，可能低于 0.5。实际倍率见响应头 `X-Diagram-PNG-Scale`。超大图建议导出 SVG。PNG 中文显示依赖系统字体。

成功返回 HTTP 200。失败时返回 JSON 对象，`error` 字段说明原因。400 表示输入有误，404 表示路径不存在，405 表示渲染方法有误，415 表示内容类型不支持，500 表示渲染失败。

## 核对没有声明外键的表

```sh
curl -fsS http://127.0.0.1:4711/api/v1/er/inspect --json '{
  "sql":"CREATE TABLE users(id INT PRIMARY KEY); CREATE TABLE orders(id INT PRIMARY KEY, user_id INT);"
}'
```

返回值包括 `tables`、`relationships`、`suggestions` 和 `warnings`。示例中的显式关系为空，候选为 `users.id → orders.user_id`。确认字段、方向、基数和推断依据后，将选中的 `suggestions[].id` 字符串原样放入 `acceptedRelationships`，连同相同的 `sql` 提交至 `/api/v1/render`。渲染时会重新核对候选，无法匹配的 ID 会返回 400。歧义、复合主键或类型不匹配时可能没有候选。

## 自动布局

陈氏、实体直连和表格型仅使用水平和垂直连线。陈氏图的默认 JSON 导出会同步修正旧版斜线及对应的菱形和基数位置。对未指定连线和基数位置的树形图，如果孤立表导致分组框误包其他实体，会尝试按关系重新排布。指定 `layout: false` 可保留原始坐标和线段。

`notation: "attribute"` 使用放射状字段连线，实体之间可以斜连。网页中拖动后导出的 JSON 可直接用于渲染。在 `erEntity`、`erDiamond` 或单个 `fields[]` 对象中设置 `"attributeOffset": {"x": 30, "y": -15}`，可在自动位置的基础上右移 30、上移 15 个图纸像素。实体位移会同步作用于其字段。其他表示法忽略这些偏移。

SQL 预览与渲染共用本机训练的人员角色模型和业务规则，缺失或损坏的角色权重会退回到规则。模型推断的未声明外键仍需通过 `acceptedRelationships` 确认。陈氏网格自动布局使用本地排序模型，并保留通过校验的原布局作为回退。

HTTP 服务最多并行搜索 2 个陈氏自动布局，其余最多 8 个等待。超过上限返回 503，排队加执行超过 30 秒返回 504。响应头 `Server-Timing` 的 `render` 是包含排队的渲染耗时，单位为毫秒。其他表示法和无需自动布局的输入不占用此队列。

运行 `npm run api:smoke` 在独立临时端口验证 HTTP 接口，运行 `npm test` 执行完整回归。
