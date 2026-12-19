# 第三方许可与源码

[项目许可](LICENSE)只覆盖相应权利人有权许可的部分。第三方代码、图标、商标与服务保留原有授权，不受本项目非商用条款的额外限制。依赖版本与下载地址以 [package-lock.json](package-lock.json) 为准。

## 网页发布包

运行 `npm ci` 和 `npm run build`，在 `dist/third-party-licenses.txt` 查阅前端依赖的版本、版权声明和许可正文。发布网页时请保留该文件和 `license/` 页面。构建会补充 Vite 主包清单未覆盖的样式、独立 Worker 和预打包组件。

- 网格以外的部分排版路径使用 [elkjs 0.12.0](https://github.com/kieler/elkjs/tree/0.12.0)，使用 EPL-2.0 选项。上游提供 [ELK 源码](https://github.com/eclipse/elk/tree/v0.12.0)和[对应发布包](https://registry.npmjs.org/elkjs/-/elkjs-0.12.0.tgz)。项目未修改其库源码，浏览器加载独立的 ELK Worker。
- [JSZip 3.10.1](https://github.com/Stuk/jszip/tree/v3.10.1) 使用 MIT 选项，其许可文件同时载有另一可选许可。压缩组件 pako 保留 MIT 与 zlib 声明。
- React、React Flow、Dagre、i18next、Tailwind CSS 等保留各自的许可。Lucide 图标保留 ISC 以及来自 Feather 的图标对应的 MIT 许可。第三方标志与脚手架示例素材的权利归原权利人所有。
- 访问统计通过浏览器直接请求 [Vercount](https://www.vercount.one/) 的 HTTP 服务。构建不打包它的 SDK，也不加载外部统计脚本。站点服务和用户自行配置的 AI 服务分别受服务商条款约束。

## 本地 API

本地 PNG 渲染通过 npm 安装未修改的 [@resvg/resvg-js 2.6.2](https://github.com/yisibl/resvg-js/tree/v2.6.2)，适用 [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/)。静态站点不分发其原生二进制。自行打包本地服务时，需另行核对实际分发的原生库、字体及其他依赖，提供适用的许可和源码说明。

## 历史版本

[首次引入访问统计](https://github.com/AmaTsumeAkira/se-diagram-generator/commit/d52ce5d320bcc693d0f3c2437ec4336976b080cc)至[切换前的版本](https://github.com/AmaTsumeAkira/se-diagram-generator/tree/1d5116707f83df421931f5b3a6cbd674ac0acc88)曾使用 @vercount/react 0.1.4 和 @vercount/core 0.1.0。两包声明 GPL-3.0。可查阅 [GPLv3 正文](https://opensource.org/license/gpl-3-0)、[上游源码](https://github.com/EvanNotFound/vercount)、[React 发布包](https://registry.npmjs.org/@vercount/react/-/react-0.1.4.tgz)和[核心发布包](https://registry.npmjs.org/@vercount/core/-/core-0.1.0.tgz)。历史源码与构建脚本保留在对应提交中，按各提交的锁文件和 README 构建。

新许可和依赖移除只适用于更新后的版本。历史分发应按当时的实际内容和相应许可单独核对。
