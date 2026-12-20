import type { DiagramType } from '../types/diagram'

export interface DiagramGuide {
  slug: string
  heading: string
  title: string
  description: string
  steps: string[]
  example: string
  exampleLabel: string
  tip: string
}

export const diagramGuides = {
  usecase: {
    slug: 'use-case-diagram',
    heading: '在线绘制 UML 用例图',
    title: '用例图生成器，按角色批量导入用例',
    description: '用图书借阅系统演示如何画 UML 用例图。每行填写一个角色和它能完成的操作，生成角色与用例的连线。可按读者、管理员分别下载图片，用于需求分析文档。',
    steps: [
      '在「用例图」的编辑面板点击「快速导入」，粘贴示例。',
      '点击「导入」追加角色。双击名称可修改文字，删除不需要的示例角色。',
      '点击「应用修改」核对每个角色的权限，再从「导出图片」下载全图或分图。',
    ],
    exampleLabel: '图书借阅系统 · 快速导入文本',
    example: `读者 检索图书 预约借阅 续借图书
管理员 登记新书 办理借书 确认归还`,
    tip: '用例名写成角色想完成的操作，例如「预约借阅」。一个用例里的文字要连写，空格会把它拆成两个用例。',
  },
  structure: {
    slug: 'function-structure-diagram',
    heading: '在线绘制系统功能结构图',
    title: '系统功能结构图生成器，从模块清单生成层级图',
    description: '将系统名称、业务模块和具体功能整理成树状功能结构图。以图书管理系统为例，演示如何批量导入模块、增加子节点、调整字号和间距，让各层功能一目了然。',
    steps: [
      '第一行只写系统名称。之后每行先写模块名，再用空格分隔该模块下的功能。',
      '打开「功能结构图」的「快速导入」，粘贴文本并点击「导入」。这会替换当前编辑面板中的结构。',
      '按需添加子节点，调整字号和间距，点击「应用修改」查看整棵功能树。',
    ],
    exampleLabel: '图书管理系统 · 快速导入文本',
    example: `图书管理系统
馆藏管理 图书入库 图书分类 库存盘点
借阅管理 借书登记 续借处理 归还登记
读者管理 读者注册 借阅证挂失`,
    tip: '同一层的模块尽量按同一标准划分。例如「借阅管理」和「读者管理」并列，「归还登记」放在「借阅管理」下。',
  },
  flowchart: {
    slug: 'flowchart',
    heading: '在线生成程序流程图',
    title: '程序流程图生成器，支持拖拽绘图、条件分支和 Mermaid 导入',
    description: '将开始、处理、判断等组件拖到画布，直接连接图形并双击修改文字。也可导入 Mermaid 登录流程，练习绘制条件分支、错误重试和流程结束。',
    steps: [
      '从左侧组件框把图形拖到画布。双击图形改名，拖动四角调整大小。手机上点「组件」添加图形。',
      '从图形边缘的圆点拖到另一图形即可连线。拖到空白处可以直接创建下一步。手机上点「连线」，再依次点起点和终点。',
      '双击箭头修改分支条件。要在中间加一步，把组件拖到连线上。要改变去向，选中线后拖动箭头端的圆点。',
      '想试试下方示例，可展开「导入 Mermaid」，粘贴代码并点击「导入并替换流程」。导入后可撤销。',
    ],
    exampleLabel: '账号登录 · Mermaid 流程图',
    example: `flowchart TD
  A([开始]) --> B[输入账号密码]
  B --> C{格式校验通过？}
  C -->|否| B
  C -->|是| D{账号密码正确？}
  D -->|是| E[进入首页]
  D -->|否| F[提示登录失败]
  E --> G([结束])
  F --> G`,
    tip: '格式校验失败时，将「否」分支连回「输入账号密码」。按住 Shift 可多选图形并一起移动。点击「自动排列」可重新整理整张流程图。',
  },
  entity: {
    slug: 'entity-attribute-diagram',
    heading: '在线绘制实体属性图',
    title: '实体属性图生成器，批量绘制实体和属性椭圆',
    description: '把数据库字段清单转换为实体属性图。矩形表示实体，周围的椭圆表示属性。可一次导入图书和读者等多个实体，再按实体分别导出，方便放到数据库设计章节。',
    steps: [
      '打开「实体属性图」的「快速导入」。每行先写实体名，后面依次列出属性。',
      '粘贴文本并点击「导入」追加实体。核对各实体的属性，删除不需要的示例项。',
      '点击「应用修改」和「导出图片」。选取单个实体下方的 SVG，或用 SVG ZIP 下载全部分图。在 Word 中选择「插入 → 图片」插入解压后的 SVG 文件。',
    ],
    exampleLabel: '图书与读者 · 快速导入文本',
    example: `图书 图书编号 书名 作者 出版社 出版日期
读者 读者编号 姓名 联系电话 办证日期`,
    tip: '同一个属性名可以出现在多个实体中。需要进一步展示读者与图书的借阅关系时，可在「总体ER图」中添加联系。',
  },
  er: {
    slug: 'er-diagram',
    heading: 'SQL 转 ER 图',
    title: 'SQL 转 ER 图生成器，导入建表语句绘制实体关系图',
    description: '粘贴 MySQL、PostgreSQL 或 SQLite 建表语句，按主键和外键生成 ER 图。通过客户与订单示例核对一对多关系，切换陈氏图、实体直连、字段环绕或表格型视图。',
    steps: [
      '在「总体ER图」中选择「仅本地解析」，粘贴建表语句或点击「选择文件」打开 .sql 文件。',
      '点击「生成 ER 图」。示例应解析出两张表和一条关系，客户一侧标 1，订单一侧标 N。',
      '选择「陈氏」查看关系菱形，或切换至「表格型」核对字段和键，再导出图片。',
      '在「字段环绕」中，字段围绕实体排成一圈。默认显示简短注释或字段名，左下角可切换到「字段名和类型」。拖动实体可整组移动，字段和关系菱形也能单独拖动。点击「恢复自动布局」可重排未锁定内容。',
      '如果只需要数据库表结构，导入 SQL 后直接点击「导出 Word 三线表」。每张表会单独编号，保存在同一个可编辑的 Word 文档中。',
    ],
    exampleLabel: '一个客户对应多张订单 · SQL 建表语句',
    example: `CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name VARCHAR(80)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);`,
    tip: '缺少外键声明时，本地解析器会根据字段名和类型寻找可能的关系。若出现「待确认的关系」，只勾选符合业务规则的项，再点击「添加已选关系」。',
  },
  sequence: {
    slug: 'sequence-diagram',
    heading: '在线绘制 UML 时序图',
    title: '时序图生成器，导入 Mermaid 绘制请求与响应',
    description: '用查询库存的例子绘制 UML 时序图，按时间顺序展示顾客、商城和库存服务之间的交互。支持从 Mermaid 导入参与者和消息，拖动调整顺序，区分同步、异步和返回消息。',
    steps: [
      '在「时序图」中点击「导入 Mermaid」，粘贴示例并点击「导入」。',
      '核对参与者和消息方向。按实际调用顺序拖动消息，将库存结果放在查询请求之后。',
      '点击「应用修改」，从上到下检查请求和返回路径，再导出时序图。',
    ],
    exampleLabel: '查询商品库存 · Mermaid 时序图',
    example: `sequenceDiagram
  actor U as 顾客
  participant S as 商城
  participant I as 库存服务
  U->>S: 查看商品
  S->>I: 查询可售数量
  I-->>S: 返回库存
  S-->>U: 展示商品详情`,
    tip: '消息旁的 S、A、R 分别表示同步、异步和返回。示例里的两条返回消息用 -->> 表示，箭头指向发起请求的一方。',
  },
  class: {
    slug: 'class-diagram',
    heading: '在线绘制 UML 类图',
    title: '类图生成器，使用 Mermaid 定义属性、方法和类关系',
    description: '用订单和订单明细演示 UML 类图的画法。从 Mermaid 导入类名、属性、方法与组合关系，在连线两端标明数量范围。编辑器还可区分类、接口和枚举。',
    steps: [
      '在「类图」中点击「导入 Mermaid」，粘贴 classDiagram 示例并确认导入。',
      '检查 Order 和 OrderItem 的属性与方法。在对应的类卡片中可补充成员。',
      '点击「应用修改」，查看订单与明细之间的组合关系和两端的数量标记。',
    ],
    exampleLabel: '订单与明细 · Mermaid 类图',
    example: `classDiagram
  class Order {
    -String orderNo
    +total() Decimal
  }
  class OrderItem {
    -int quantity
    -Decimal unitPrice
    +subtotal() Decimal
  }
  Order "1" *-- "1..*" OrderItem : 包含`,
    tip: '示例中的 1..* 表示一张订单至少包含一条明细。如果系统允许保存空订单，可在导入前将它改成 0..*。',
  },
  activity: {
    slug: 'activity-diagram',
    heading: '在线绘制 UML 活动图',
    title: '活动图生成器，绘制业务动作与审批分支',
    description: '用请假审批示例展示 UML 活动图中的开始、动作、判断和结束节点。导入 Mermaid 后可以编辑每条连线的条件，检查批准与驳回两种结果各自触发的业务动作。',
    steps: [
      '在「活动图」中点击「导入 Mermaid」，粘贴请假审批示例并点击「导入」。',
      '在连线列表中核对审批判断的两个出口，分别填入「批准」和「驳回」作为条件。',
      '点击「应用修改」，沿两条路径检查申请人能否收到对应结果。',
    ],
    exampleLabel: '请假审批 · Mermaid 活动流程',
    example: `flowchart TD
  A([开始]) --> B[提交请假申请]
  B --> C{审批结果}
  C -->|批准| D[通知申请人已批准]
  C -->|驳回| E[发送驳回原因]
  D --> F([结束])
  E --> F`,
    tip: '把条件写在线上，把实际执行的动作写在节点里。例如「驳回」是条件，「发送驳回原因」是满足条件后执行的动作。',
  },
  deployment: {
    slug: 'deployment-diagram',
    heading: '在线绘制 UML 部署图',
    title: '部署图生成器，绘制服务器、数据库和通信连接',
    description: '通过 Web 应用示例绘制部署图，说明请求如何经过反向代理、应用服务器并访问数据库。可导入简化的 Mermaid 图，设置节点类型和技术栈，在连线上注明协议或端口。',
    steps: [
      '在「部署图」中点击「导入 Mermaid」，粘贴示例并点击「导入」。',
      '在技术栈输入框中为反向代理填写 Nginx，为应用服务器填写 Spring Boot。',
      '核对连线上的通信协议和端口，点击「应用修改」查看部署图。',
    ],
    exampleLabel: 'Web 应用部署 · Mermaid 节点与连接',
    example: `graph TD
  gateway[网关服务器] -->|HTTPS| proxy[反向代理]
  proxy -->|HTTP 8080| app[应用服务器]
  app -->|TCP 5432| db[(PostgreSQL)]`,
    tip: '方括号节点默认识别为服务器。数据库节点在方括号内再加一对圆括号，例如 db[(PostgreSQL)]。',
  },
} satisfies Record<DiagramType, DiagramGuide>
