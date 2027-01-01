# 前端代码规范与构建门禁（AP-371）

前端以 **Biome 2.6.12**（lint + format + import 排序一体化）+ **TypeScript 全严格模式**作为代码质量门禁。
任何不符合规范的代码都会在 `npm run build` 与 CI 中直接导致构建失败（build error），不允许带病合并。

## 工具与配置

- `frontend/biome.json`：启用 `recommended` 规则集，所有格式、导入排序与 lint 诊断均以 error 级别阻断；
  并额外强化 `noUnusedVariables` / `noUnusedImports` / `noUnusedFunctionParameters` / `useConst` / `useTemplate` / `useNodejsImportProtocol`。
- `frontend/tsconfig.json`：`strict: true`，移除 `noImplicitAny` / `strictNullChecks` / `strictPropertyInitialization` / `useUnknownInCatchVariables` 的弱化覆盖。
- 统一代码风格：2 空格缩进、双引号、分号、尾逗号、120 列宽、LF 行尾（与根目录 `.editorconfig` 一致）。

## 门禁命令

| 命令 | 作用 |
|---|---|
| `npm run lint` | `biome check . --error-on-warnings`，检查 lint、格式与导入排序，发现任意 error/warning 即失败 |
| `npm run lint:fix` | `biome check --write --unsafe .`，自动修复格式、导入排序与可自动修复的 lint 问题 |
| `npm run typecheck` | `tsc --noEmit`（全严格模式） |
| `npm run build` | `npm run lint && npm run typecheck && vite build`，规范违规直接 build error |
| `npm test` | Vitest 单元测试 |

CI（`.github/workflows/ci.yml`）在 `npm ci` 后单独执行 `npm run lint`，随后执行 `npm run typecheck`、`npm test`、`npm run build`、`npm audit --audit-level=high`。

## 针对本项目关闭的规则及原因

| 规则 | 原因 |
|---|---|
| `useExhaustiveDependencies` | Biome 自动补全依赖易引入无限循环，由代码评审控制 |
| `noExplicitAny` | 测试 mock 与外部 JSON 边界存在合理 `any` |
| `noNonNullAssertion` | 测试 DOM 查询与已校验非空场景常用 `!` |
| `noDescendingSpecificity` | CSS 按组件顺序书写，不强制选择器特定性降序 |
| `noArrayIndexKey` / `noAssignInExpressions` / `noTemplateCurlyInString` | 静态列表、e2e 脚本与文档字符串中的常见写法 |
| `noDangerouslySetInnerHtml` | 富文本渲染必须使用；输入已由 `RichTextSanitizer` 消毒 |
| `noUnknownTypeSelector` / `noImportantStyles` / `noAccumulatingSpread` | 中文类名选择器与少量样式覆盖 / 性能建议 |
| `useSemanticElements` / `noStaticElementInteractions` / `useKeyWithClickEvents` | 现有 UI 大量基于 div 点击区域，改造涉及布局与 e2e 选择器；ARIA 属性有效性（`useAriaPropsSupportedByRole`）与 SVG 可访问性（`noSvgWithoutTitle`）仍强制开启 |

## 验证方式

在 `frontend/src` 下新增一个包含未使用变量、双引号与不规范缩进的 `.ts` 文件，运行 `npm run build` 应直接报 Biome 错误并退出非 0；删除后重新构建通过。
