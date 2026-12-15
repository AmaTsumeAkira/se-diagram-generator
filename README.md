# 软件工程图生成器 · SE Diagram Generator

在线软件工程图表绘制工具，支持**用例图、功能结构图、实体属性图、总体 ER 图、时序图、类图、活动图、部署图、程序流程图**九类图，可视化编辑，一键导出 PNG / SVG / draw.io / Visio。支持中英文切换。

## 在线访问

- **[lct.fromakira.cn](https://lct.fromakira.cn/)** （腾讯云 Pages）
- **[amatsumeakira.github.io/se-diagram-generator](https://amatsumeakira.github.io/se-diagram-generator/)** （GitHub Pages 备用）

## 功能特性

- **用例图** — 多角色火柴人 + 椭圆用例，正方形网格布局，箭头精准连接，椭圆按文字动态宽度
- **功能结构图** — 树状直角层级结构，根/模块/功能三色标签，模块外框包裹，竖排文字防溢出
- **实体属性图** — 椭圆极坐标系放射布局，多实体网格排列，等角度间距环绕
- **可视化编辑** — 双击编辑、拖拽排序、Tab 快速新建、Delete 快捷删除
- **撤销/重做** — Ctrl+Z / Ctrl+Y 编辑器全链路同步
- **快速导入** — 空格分隔文本，一行一个角色/实体，批量创建
- **导出图片** — 全图/分图裁剪导出，复制模式适配论文插图
- **导入/导出数据** — JSON 完整配置 + Markdown 快速格式，一键导入导出
- **本地持久化** — localStorage 自动保存，刷新不丢失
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

JSON 支持导入全部或部分图表。每张图需要包含 `nodes` 和 `edges` 数组，两个空数组表示清空该图。纯文本导入只替换当前图，Markdown 只替换识别到的用例图、功能结构图和实体属性图。确认前可以检查每张图的节点数变化。

浏览器在本地保留最近一次成功备份的导入前数据。通过「更多 → 恢复导入前的图表」可以恢复受影响的图。重要修改仍建议单独导出 JSON。

## 本地检查

```bash
npm run lint
npm run typecheck:api
npm test
npm run build
```

## 技术栈

React 19 + TypeScript + Vite + @xyflow/react + dagre + Tailwind CSS + i18next

## 许可证

MIT
