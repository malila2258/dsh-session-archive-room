# 更新日志

## 0.2.1 — 2027-01-01

### English

- **Bilingual UI with a manual selector**: the Archive Room panel, sidebar entry, dialogs, toasts, and empty/error states follow the host locale by default (Chinese when DSH is Chinese; English on every other host language). **Settings → Interface language** adds **Follow DSH / Simplified Chinese / English**; the saved choice (`preferences.language`: `auto` / `zh` / `en`, default `auto`) overrides the host locale for plugin copy, errors, dates, and classifier output language immediately after saving, while existing category names, descriptions, and reasons stay as written.
- **Settings dialog layout and model picker**: the dialog returns to the normal auto-height modal sizing (maximum `min(88vh, 760px)`), with a fixed header and fixed Cancel / Save action bar while the middle body scrolls, so Save stays reachable without stretching the dialog to fill the screen. The model selector is now a single dropdown (follow the host default or pick an available model); the permanent shortcut chips and manual text entry are gone. Settings labels and hints are slightly larger, and the copy is shorter.
- **Category drag cleanup**: removed the `⋮⋮` drag handle and the drag instruction hint. Dragging the whole category row still reorders categories, and a focused category button still supports the Up / Down keys.
- **Localized server responses**: a new `x-dsh-locale` request header (`zh*` → Chinese, anything else → English) reports the host locale. The effective language prefers a manually pinned plugin language and otherwise follows the host; responses keep the same error `code` and HTTP status. Unknown internal errors now return a generic localized message and log details instead of leaking them. Requests without the header still receive Chinese for 0.2.0 compatibility and do not change any preference.
- **Bilingual AI classification**: prompts and the required output language follow the effective interface language. Manual classification uses the request language; background auto-classification uses the persisted effective language (`preferences.locale`, updated only when it changes; pinned languages are not overwritten by host reports). Failure messages are stored in the task language. The JSON contract, field names, and thresholds are unchanged; English prompts ask for English names, descriptions, and reasons. Digest role labels and truncation markers are localized, while the content fingerprint is unchanged.
- **Limits and portability**: category names now accept up to 48 characters (was 24) and descriptions up to 240 (was 120). Manual assignments store the language-neutral reason `manual`; the client localizes it and still understands legacy `手动归类` records. AI-generated titles, category names, descriptions, and reasons are shown as written.
- **Packaging and docs**: added `locale/zh.json`, `locale/en.json`, `README.en.md`, and `DESIGN.en.md`; the client now injects `@deepseek-ai/dsh-client-locale`; the test suite grew from 62 to 85 tests.

### 中文

- **界面中英双语并可手动选择**：归档室主面板、侧栏入口、弹窗、toast、空态与错误提示默认跟随宿主界面语言（DSH 为中文时显示中文，其他宿主语言一律回退英文）。**设置 → 界面语言** 提供 **跟随 DSH / 简体中文 / English** 三档，选择保存在 `preferences.language`（`auto` / `zh` / `en`，旧状态默认 `auto`）；保存后本面板、错误提示、日期格式与分类员输出语言立即切换，已有的分区名、说明与理由保持原样。
- **设置弹窗布局与模型选择**：设置弹窗回到常规自动高度（最大 `min(88vh, 760px)`），标题栏与「取消 / 保存设置」操作栏固定，只有中间正文独立滚动；保存按钮可见、不会被正文覆盖，也不会再把弹窗强行撑满宿主。分类模型改为单一下拉框（跟随宿主默认模型或选择可用模型），去掉常驻的快捷模型列表与手动文本输入；设置区字号略微放大，文案更精简。
- **分区拖动精简**：去掉分区前方的 `⋮⋮` 拖动手柄与「拖动 ⋮⋮ 调整分区顺序」提示。直接拖动分区整行仍可调整顺序，聚焦分区后仍可用 ↑ / ↓ 键移动。
- **服务端响应本地化**：新增 `x-dsh-locale` 请求头（`zh*` 中文，其余英文）上报宿主语言；有效语言优先取插件里手动固定的语言，否则跟随宿主，控制用户可见的错误消息、诊断、默认标题与模型标签；错误 `code` 与 HTTP 状态码保持不变。未知内部错误统一返回本地化的通用提示，原始细节只写日志、不再回传。不带该请求头的请求仍按中文输出（兼容 0.2.0），且不会改写语言偏好。
- **AI 分类双语**：系统/用户提示词与要求模型输出的语言跟随有效界面语言。手动分类使用请求语言；后台自动分类使用持久化的有效语言（`preferences.locale`，仅值变化时写盘；固定语言不会被宿主上报覆盖）；失败信息按任务语言落库。JSON 契约、字段名与阈值不变；英文提示词要求英文的名称、说明与理由。摘要角色标签和截断标记按语言输出，内容指纹不变。
- **上限与可移植性**：分区名称上限由 24 字符提高到 48，说明由 120 提高到 240。手动归类理由改为语言无关的 `manual`，客户端显示时本地化并兼容旧数据的 `手动归类` 记录；AI 生成的标题、分区名、说明与理由原样展示。
- **打包与文档**：新增 `locale/zh.json`、`locale/en.json`、`README.en.md`、`DESIGN.en.md`；客户端注入新增 `@deepseek-ai/dsh-client-locale`；测试由 62 项增至 85 项。

### 兼容性 / Compatibility

- 状态文件版本仍为 1；旧状态缺少 `preferences.locale` 时默认 `zh`，缺少 `preferences.language` 时默认 `auto`（跟随 DSH），其他字段不变。旧版客户端（不带 `x-dsh-locale`）行为与 0.2.0 一致。
- State file version stays 1. A missing `preferences.locale` defaults to `zh`; a missing `preferences.language` defaults to `auto` (follow DSH). All other fields are unchanged. Old API clients that do not send `x-dsh-locale` keep the 0.2.0 Chinese behavior.

## 0.2.0 — 2026-12-30

首次公开发布版本。

### 新特性

- **AI 分类默认关闭**：安装后所有人工操作（移动到分区、新建 / 改名 / 合并 / 删除分区、拖动排序、预览、恢复等）完整可用；只有你在设置里主动开启「自动整理」，AI 才会自动分类新归档的会话，以及重新归档后内容有变化的会话。手动「交给分类员」「整理待整理」始终可用，且不会擅自打开自动开关。
- **两种分类依据**（设置 → 分类依据）：
  - **对话摘要**（默认）：发送会话标题、工作区名称与有界对话摘要；摘要字数预算可调（500–30000 字，默认 5000 字）。
  - **仅会话标题**（最省 token）：只发送标题、工作区名称与分区清单，不发送任何对话内容；适合标题含义清楚的场景，拿不准时分类员会选「待整理」。
- `POST /settings` 新增 `classifyMode`（`summary` / `title`）与 `summaryBudget`（500–30000 的整数）；旧状态文件缺少这两个字段时自动使用默认值，原有偏好保持不变。
- 内容指纹与摘要解耦：指纹只由完整对话正文决定，不受标题、摘要预算或截断策略影响；调整预算 / 切换分类依据不会让已有的 AI 归属、待确认建议或抑制失效，也不会自动重跑已成功的 AI 归属。

### 修复与改进

- **待确认建议的同名分区提示**：新建型建议的名称与已有分区同名（原本同名，或用户改名后撞名）时，卡片不再写「建议新建 / 采纳并新建分区」，而是提示已有同名分区并显示「采纳并归入」；采纳时复用已有分区，不重复新建，也不覆盖已有分区的描述。
- **采纳结果准确反馈**：`POST /hints/accept` 返回实际归入的分区与是否新建；界面按结果显示「新分区已建好」或「已归入某分区」。
- **采纳建议不再悄悄改归**：用户明确选择的目标分区若已不存在，直接返回 `CATEGORY_NOT_FOUND`（提示刷新重试），而不是静默回退到原建议分区或新建分区。
- **关闭自动整理更彻底**：分类进行中关闭自动整理时，在途的自动分类结果作废（不落账、不写建议、不记失败）；手动分类不受影响。
- **主动取消不消耗重试次数**：分类进行中重新排队、人工移动、恢复会话等主动中止（`MODEL_ABORTED`）不再记为一次失败尝试。
- **整理待整理不重复排队**：`requeueInbox` 跳过正在分类或已在队列中的会话，避免同一条会话被并发 / 重复调用模型。
- **分区编辑不再被轮询覆盖**：分区管理弹窗只在选中分区或其服务端名称 / 描述真正变化时同步输入框，后台刷新不再冲掉正在编辑的内容。
- **状态文件加固**：读入状态时拒绝 `__proto__`、`constructor`、`prototype` 等保留键，避免原型污染。
- **开源资料**：新增 [MIT LICENSE](./LICENSE)、`.gitignore`、`.gitattributes`、[CHANGELOG.md](./CHANGELOG.md)、GitHub Actions CI；重写 README 与脱敏后的 [说明.md](./说明.md)。

### 兼容性说明

- `engines.dsh` 明确为 `>=0.4.0-rc.2 <0.5.0-0`；`engines.node` 保持 `>=22`；无第三方运行时依赖。
- 状态文件版本仍为 1；旧状态文件的 `preferences` 会自动补齐 `classifyMode: 'summary'` 与 `summaryBudget: 5000`，原有 `autoClassify` 与 `model` 原样保留。
- 内容指纹改为对完整对话正文计算（早期版本基于截断后的摘要文本）。从早期内部版本升级时，既有 AI 归属的指纹会不一致，在自动整理开启时会重新判断一次；人工锁定的归属、待确认建议与抑制记录不受影响。

### 更早版本（内部）

- **0.1.1**：新增分区拖动排序（`POST /categories { op: 'reorder' }`）、整行拖拽与 `⋮⋮` 手柄、前半 / 后半区插入指示线、乐观更新与失败回滚、聚焦手柄后 ↑ / ↓ 键逐位移动。
- **0.1.0**：首个可运行版本：独立归档室页面、AI 分类员与阈值决策、人工锁定与抑制、分区新建 / 改名 / 合并 / 删除、纯文本预览、恢复 / 恢复并打开、设置自动整理开关与模型、原子存储与只读保护。
