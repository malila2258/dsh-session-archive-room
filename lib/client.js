// dsh-session-archive-room — browser half (plain JS + React.createElement, no build step).
// 独立的「归档室」主面板 + 侧栏入口：浏览已归档会话、查看纯文本预览、手动/自动分类、恢复。
(function () {
  if (typeof window === 'undefined' || !window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') return;
  window.__ModuleLoader__.load({
    id: 'dsh-session-archive-room',
    factory: function factory(require) {
      const React = require('react');
      const h = React.createElement;
      const useState = React.useState;
      const useEffect = React.useEffect;
      const useCallback = React.useCallback;
      const useRef = React.useRef;
      const useMemo = React.useMemo;

      const PACKAGE_ID = 'dsh-session-archive-room';
      const PANEL_ID = 'session-archive-room';
      const API_BASE = '/dsh-session-archive-room';
      const PLUGIN_HEADER = 'x-dsh-plugin';
      const MAX_AUTO_ATTEMPTS = 3;
      const SUMMARY_BUDGET_MIN = 500;
      const SUMMARY_BUDGET_MAX = 30000;
      const SUMMARY_BUDGET_DEFAULT = 5000;
      const LOCALE_HEADER = 'x-dsh-locale';
      const LOCALE_NS = PACKAGE_ID;

      /* ------------------------------------------------------------- i18n */
      const MESSAGES = {
        zh: {
          'nav.title': '归档室',
          'common.untitled': '未命名会话',
          'common.ungrouped': '未分组',
          'time.unknown': '时间未知',
          'time.justNow': '刚刚',
          'time.minutesAgo': '{n} 分钟前',
          'time.hoursAgo': '{n} 小时前',
          'time.daysAgo': '{n} 天前',
          'time.seconds': '{n} 秒',
          'time.minutes': '{n} 分钟',
          'time.hours': '{n} 小时',
          'status.classifiedUser': '人工归类',
          'status.classifiedAi': 'AI 归类',
          'status.hint': '待确认',
          'status.inbox': '待整理',
          'status.queued': '排队中',
          'status.classifying': '分类中',
          'status.ignored': '已忽略',
          'status.categoryDeleted': '分区已删除',
          'status.failed': '分类失败',
          'status.stale': '待重新分类',
          'status.unclassified': '未分类',
          'search.userTag': '人工归类 人工',
          'search.aiTag': 'AI 归类',
          'preview.aria': '对话预览：{title}',
          'preview.subtitle': '纯文本预览 · 共 {count} 条消息',
          'preview.subtitleTruncated': '（已截断，展示最近部分）',
          'preview.subtitleIdle': '只读取并展示会话正文里的对话文本，不含工具输出与思考过程',
          'preview.closeAria': '关闭预览',
          'preview.loading': '正在读取归档会话…',
          'preview.loadError': '读取预览失败：{error}',
          'preview.retry': '重试',
          'preview.truncatedBanner': '这个会话较长，预览只保留最近的对话内容。',
          'preview.emptyTitle': '没有可展示的文本消息',
          'preview.emptyText': '这个归档会话里没有纯文本形态的用户或助手消息。',
          'preview.roleUser': '用户',
          'preview.roleAssistant': '助手',
          'preview.close': '关闭',
          'preview.restore': '恢复',
          'preview.restoreOpen': '恢复并打开',
          'settings.title': '归档室设置',
          'settings.sub': '自动整理默认关闭；可按需开启，并选择界面语言、分类依据与模型',
          'settings.closeAria': '关闭设置',
          'settings.languageLabel': '界面语言',
          'settings.languageAuto': '跟随 DSH',
          'settings.languageZh': '简体中文',
          'settings.languageEn': 'English',
          'settings.languageHint': '默认跟随 DSH 界面语言；也可以固定为中文或 English。保存后本面板、提示与 AI 分类输出语言一起切换；已有的分区名、说明与分类理由保持原样。',
          'settings.autoLabel': '自动整理归档会话',
          'settings.autoHint': '默认关闭；只有你主动开启后，分类员才会自动整理新归档的会话，以及重新归档后内容有变化的会话。人工归类过的会话永远不会被自动覆盖；关闭只暂停自动触发，手动「交给分类员」仍然可用。',
          'settings.modeLabel': '分类依据',
          'settings.modeSummary': '对话摘要（默认；可调摘要预算）',
          'settings.modeTitle': '仅会话标题（最省 token）',
          'settings.modeSummaryHint': '把会话标题、工作区名称与有界对话摘要发给分类员；超长时保留首条用户消息与最近的对话。',
          'settings.modeTitleHint': '只把会话标题、工作区名称与分区清单发给分类员，不发送任何对话内容；适合标题含义清楚的场景。',
          'settings.budgetLabel': '摘要字数预算',
          'settings.budgetHint': '500–30000 字，默认 5000。只影响「对话摘要」模式：预算越大，分类员能看到的对话越多，消耗的 token 也越多；「仅会话标题」模式下不使用。',
          'settings.modelLabel': '分类模型',
          'settings.modelPlaceholder': '留空：跟随宿主默认模型；或填写 provider/model',
          'settings.modelAria': '分类模型（provider/model）',
          'settings.hostDefault': '宿主默认',
          'settings.modelHint': '格式为 provider/model。留空时跟随宿主当前默认模型；固定后若该模型不可用会直接报错并停下，不会偷偷改用其他模型。',
          'settings.modelsLoading': '正在读取宿主可用模型…',
          'settings.modelsError': '读取可用模型清单失败：{error}（仍可手动填写 provider/model）',
          'settings.defaultModel': '宿主默认：{model}',
          'settings.availableModels': '宿主当前可用模型：{detail}',
          'settings.modelCount': '{count} 个（点击下方快速填入）',
          'settings.modelChipDefault': '（默认）',
          'settings.privacyStrong': '隐私说明：',
          'settings.privacySummary': '当前分类依据为「对话摘要」：分类员会收到归档会话的标题、工作区名称，以及首条用户消息与最近几轮对话的纯文本摘录（按你设置的摘要预算截取，上限 30000 字，默认约 5000 字；已排除工具调用、工具输出、思考过程和系统内容），以及现有分区的名称与描述。',
          'settings.privacyTitle': '当前分类依据为「仅会话标题」：分类员只会收到归档会话的标题、工作区名称，以及现有分区的名称与描述，不会收到任何对话内容。',
          'settings.privacyTail': '它不会读取其他会话，也不会进入聊天上下文；所有会话原文和分类记录只保存在本机。',
          'settings.saveFailed': '保存失败：{error}',
          'settings.cancel': '取消',
          'settings.saving': '保存中…',
          'settings.save': '保存设置',
          'settings.budgetError': '摘要预算需为 {min}–{max} 之间的整数（字符数）',
          'cat.created': '已新建分区「{name}」',
          'cat.updated': '分区「{name}」已更新',
          'cat.merged': '已将「{source}」合并到「{target}」',
          'cat.deleted': '已删除分区「{name}」，其中会话已回到待整理',
          'cat.manageTitle': '分区管理',
          'cat.emptySub': '现在还没有任何分区。',
          'cat.closeManageAria': '关闭分区管理',
          'cat.noCategories': '还没有分区',
          'cat.noCategoriesText': '新建一个分区后，就可以把归档会话移进去；分类员也可以按你的分区描述自动整理。',
          'cat.new': '＋ 新建分区',
          'cat.newTitle': '新建分区',
          'cat.newSub': '给一类归档会话一个安稳的位置。名称和描述也会提供给分类员参考。',
          'cat.closeNewAria': '关闭新建分区',
          'cat.nameLabel': '分区名称',
          'cat.namePlaceholder': '例如：编程开发、生活日常、论文研究',
          'cat.nameHint': '2–48 个字；不能与已有分区重名（忽略首尾空格与大小写）。',
          'cat.descLabel': '分区描述',
          'cat.descPlaceholder': '这个分区收纳什么类型的会话？例如：写代码、调试报错、工程结构讨论',
          'cat.descHint': '1–240 个字，写得越清楚，分类员判断得越稳。',
          'cat.cancel': '取消',
          'cat.createSubmit': '创建分区',
          'cat.manageSub': '改名或改描述不会移动会话；合并与删除请留意下面的说明。',
          'cat.pickAria': '选择要管理的分区',
          'cat.nameHintEdit': '2–48 个字；不能与其他分区重名。',
          'cat.descHintEdit': '1–240 个字。当前分区有 {count} 个归档会话。',
          'cat.save': '保存修改',
          'cat.mergeLabel': '合并到其他分区',
          'cat.mergeHint': '把这个分区里的所有会话（包括人工锁定的）和建议一起移到目标分区，然后移除「{name}」。目标分区的名称与描述保持不变。',
          'cat.noMergeTargets': '没有其他分区可以合并。',
          'cat.mergeSelectAria': '选择合并的目标分区',
          'cat.mergePlaceholder': '选择目标分区…',
          'cat.mergeBtn': '合并并移除当前分区',
          'cat.deleteTitle': '删除分区',
          'cat.deleteText': '删除后，分区里的人工归属和 AI 归属都会清空，这些会话回到「待整理」，并且会暂时被保护起来，不会被自动分类或自动重建分区；直到你手动点「交给分类员」。',
          'cat.deleteBtn': '删除分区…',
          'cat.deleteConfirm': '确定删除「{name}」吗？其中 {count} 个会话会回到待整理。',
          'cat.working': '处理中…',
          'cat.confirmDelete': '确认删除',
          'cat.close': '关闭',
          'hint.previewTitle': '查看对话预览',
          'hint.workspace': '工作区：{name}',
          'hint.recentActivity': '最近活动：{time}',
          'hint.model': '模型 {model}',
          'hint.reasonLabel': '分类员理由',
          'hint.confidenceFoot': '置信度 {confidence}，低于自动处理门槛，所以先交给你确认。',
          'hint.confidenceUnknown': '未给出',
          'hint.needsConfirm': '这条归类建议需要你确认。',
          'hint.sameName': 'AI 建议新建一个分区，但已有同名分区「{name}」：采纳会直接归入这个已有分区，不会重复新建。',
          'hint.newLead': 'AI 建议新建一个分区。你可以先改名字和描述，再决定是否采纳：',
          'hint.newNameLabel': '新分区名称',
          'hint.newDescLabel': '新分区描述',
          'hint.newFieldsHint': '名称 2–48 字，描述 1–240 字；若名称与已有分区重名，会直接归入那个已有分区。',
          'hint.acceptInto': '采纳并归入「{name}」',
          'hint.acceptNew': '采纳并新建分区',
          'hint.ignore': '忽略建议',
          'hint.viewPreview': '查看预览',
          'hint.orExisting': '或者不新建，直接归入已有分区：',
          'hint.chooseExistingAria': '选择已有分区',
          'hint.chooseExisting': '选择已有分区…',
          'hint.moveToChosen': '改归所选分区',
          'hint.suggestedLead': 'AI 建议把这个会话归入：',
          'hint.categoryMissing': '（分区已不存在）',
          'hint.originalMissing': '（原分区已不存在，请改选）',
          'hint.acceptTarget': '采纳时归入：',
          'hint.noCategories': '还没有分区',
          'hint.chooseTarget': '选择要移入的分区…',
          'hint.acceptMove': '采纳并移入所选分区',
          'hint.accept': '采纳建议',
          'session.manualReason': '手动归类',
          'session.reasonLabel': '归类理由',
          'session.sourceUser': '来源：人工归类',
          'session.sourceAi': '来源：AI 归类',
          'session.sourceAiConfidence': '来源：AI 归类 · 置信度 {confidence}',
          'session.model': '模型 {model}',
          'session.categoryFoot': '所在分区：{name}',
          'session.inboxReason': '待整理说明',
          'session.aiUnsure': '分类员没有足够把握直接归类，先放在这里等你处理。',
          'session.statusLabel': '状态说明',
          'session.staleText': '归档会话内容有更新，之前的 AI 归类已经过期，等待重新分类。',
          'session.lastFiled': '上次归入：{name}',
          'session.lastModel': '上次模型 {model}',
          'session.heldIgnored': '你之前忽略了它的归类建议，所以不再自动整理。',
          'session.heldDeleted': '它原来所在的分区已被删除，所以回到待整理，并且暂时不会被自动分类或自动重建分区。',
          'session.retryHint': '想再让分类员判断，请点「重新分类」。',
          'session.retryIn': '将在约 {wait} 后自动重试。',
          'session.retrySoon': '马上会自动重试。',
          'session.retryStopped': '已停止自动重试，请检查后在设置里确认模型，或手动重新分类。',
          'session.failedReason': '失败原因',
          'session.attempts': '{error}（已尝试 {count} 次）',
          'session.queuedText': '已交给分类员，正在队列里等待阅读会话。',
          'session.classifyingText': '分类员正在阅读会话并判断应该归入哪个分区。',
          'session.unclassifiedAuto': '还没有归类，稍后会自动交给分类员。',
          'session.unclassifiedManual': 'AI 自动整理未开启，所以还没有归类；可以点「交给分类员」手动处理，或在设置里开启自动整理。',
          'session.queuedBtn': '排队中…',
          'session.classifyingBtn': '分类中…',
          'session.sendClassifier': '交给分类员',
          'session.reclassify': '重新分类',
          'session.sendTitle': '现在交给分类员判断',
          'session.reclassifyTitle': '清除当前归属或抑制，交给分类员重新判断',
          'session.restore': '恢复',
          'session.restoreOpen': '恢复并打开',
          'session.moveTo': '移动到分区',
          'session.moveAria': '把「{title}」移动到分区',
          'session.noCategories': '暂无分区',
          'session.movePlaceholder': '移动到分区…',
          'session.viewPreview': '查看预览',
          'toast.ignored': '已忽略这条建议，不再自动归类',
          'toast.closed': '关闭通知',
          'main.subSnapshot': '已归档 {archived} 个会话 · 已归类 {classified} 个 · {auto}',
          'main.autoOn': '自动整理开启中',
          'main.autoOff': 'AI 自动整理未开启',
          'main.subIntro': '归档会话的收纳与管理；AI 自动整理默认关闭，可按需开启',
          'main.autoToggleTitle': '切换自动整理（只影响自动触发，手动交给分类员始终可用）',
          'main.autoLabelOn': '自动整理：开',
          'main.autoLabelOff': '自动整理：关',
          'main.refreshTitle': '重新读取归档室状态',
          'main.refresh': '刷新',
          'main.settings': '设置',
          'main.allArchived': '全部归档',
          'main.hints': '待确认',
          'main.inbox': '待整理',
          'main.hintsTitle': '待确认的建议',
          'main.inboxTitle': '待整理',
          'main.categoryTitle': '分区 · {name}',
          'main.categoryPlain': '分区',
          'main.navAria': '归档分区导航',
          'main.categoriesLabel': '分区',
          'main.dragHint': '拖动 ⋮⋮ 调整分区顺序',
          'main.noCategories': '还没有分区。可以新建一个，或者让分类员在判断需要时替你建。',
          'main.manageCategories': '管理分区',
          'main.manageCategoryAria': '管理分区「{name}」',
          'main.manageCategoryTitle': '管理这个分区',
          'main.dragCategoryAria': '拖动调整分区「{name}」的顺序，聚焦后可按上下方向键移动',
          'main.dragCategoryTitle': '拖动调整分区顺序（聚焦后可按 ↑ ↓ 移动）',
          'main.refreshFailed': '刷新归档室状态失败：{error}。当前显示的是上次获取的数据。',
          'main.readOnlyBanner': '归档室状态文件正处于只读保护中：{issue}。归档会话仍可查看和恢复，但归类、移动与分区修改暂时无法保存。',
          'main.readOnlyFallback': '主文件和备份都无法读取',
          'main.serviceIssue': '归档室服务暂时不可用：{issue}',
          'main.missingSessions': '有 {count} 个归档会话暂时读不到（会话日志可能缺失或损坏），它们不会参与分类，也不会被自动移除。',
          'main.skippedPrefix': '已自动跳过 {pieces}：它们仍保留在归档里，但不会进入分类与列表。',
          'main.skippedSubagent': '{count} 个子代理会话',
          'main.skippedBlank': '{count} 个没有对话内容的空会话',
          'main.listSeparator': '、',
          'main.pausedBanner': 'AI 自动整理未开启：新归档的会话，或重新归档后内容有变化的会话，会停在「待整理」，分类员不会自动运行；你可以随时手动「交给分类员」，或在设置里选择分类依据后开启自动整理。',
          'main.enableAuto': '开启自动整理',
          'main.emptyNoArchivedTitle': '这里还没有归档会话',
          'main.emptyNoArchivedText': '在侧栏某个会话的「更多操作」里选择归档，它就会出现在归档室。归档不会删除对话，随时可以恢复。',
          'main.emptySearchTitle': '没有找到匹配的会话',
          'main.emptySearchText': '没有会话匹配「{query}」。可以换个关键词，或者清空搜索框。',
          'main.emptyHintsTitle': '没有待确认的建议',
          'main.emptyHintsText': '分类员拿不准的时候，才会把问题留到这里。现在它没有需要你确认的事情。',
          'main.emptyInboxTitle': '待整理是空的',
          'main.emptyInboxText': '没被归类或因故停在待整理的会话会出现在这里，你可以手动交给分类员。',
          'main.emptyCategoryTitle': '这个分区里还没有会话',
          'main.emptyCategoryText': '把归档会话移进来，或者在「待整理」里交给分类员按分区描述归类。',
          'main.loading': '正在打开归档室…',
          'main.openFailed': '打开归档室失败：{error}',
          'main.allSummary': '共 {archived} 个归档会话 · 已归类 {classified} · 待确认 {hints} · 待整理 {inbox}',
          'main.classifierHint': '分类员会按分区描述判断归纳',
          'main.searchPlaceholder': '搜索标题、工作区或归类理由…',
          'main.searchAria': '搜索归档会话',
          'main.foundCount': '找到 {count} 个',
          'main.showingCount': '显示 {count} 个',
          'main.workingActive': '分类员工作中 · 正在分类',
          'main.workingQueued': '分类员工作中 · 排队 {count} 个',
          'main.requeueInboxTitle': '只处理待整理里未被忽略/未被保护、且没有待确认建议的会话',
          'main.requeueInbox': '整理待整理',
          'main.requeueInboxBusy': '整理中…',
          'toast.restored': '已恢复到会话侧栏',
          'toast.restoreNoUi': '会话已恢复，但没能自动打开：宿主没有提供打开会话的接口',
          'toast.restoredOpened': '已恢复并打开会话',
          'toast.restoreOpenFailed': '会话已恢复，但没能自动打开：{error}',
          'toast.requeued': '已交给分类员重新判断，稍等片刻',
          'toast.assigned': '已移入「{name}」',
          'toast.assignedChosen': '所选分区',
          'toast.acceptedNew': '已采纳建议，新分区「{name}」已建好',
          'toast.acceptedInto': '已采纳建议，已归入「{name}」',
          'toast.acceptedDone': '已采纳建议并完成归类',
          'toast.requeuedCount': '已把 {count} 个待整理会话交给分类员',
          'toast.requeuedNone': '待整理里没有需要处理的会话',
          'toast.autoPaused': '已暂停自动整理',
          'toast.autoEnabled': '已开启自动整理',
          'toast.settingsSaved': '设置已保存',
          'toast.orderSaved': '分区顺序已保存',
          'error.network': '无法连接归档室接口：{detail}',
          'error.http': '请求失败（HTTP {status}）',
        },
        en: {
          'nav.title': 'Archive Room',
          'common.untitled': 'Untitled session',
          'common.ungrouped': 'Ungrouped',
          'time.unknown': 'Unknown time',
          'time.justNow': 'Just now',
          'time.minutesAgo': '{n} min ago',
          'time.hoursAgo': '{n} hr ago',
          'time.daysAgo': '{n} d ago',
          'time.seconds': '{n} seconds',
          'time.minutes': '{n} minutes',
          'time.hours': '{n} hours',
          'status.classifiedUser': 'Manually filed',
          'status.classifiedAi': 'AI classified',
          'status.hint': 'Needs review',
          'status.inbox': 'Unsorted',
          'status.queued': 'Queued',
          'status.classifying': 'Classifying',
          'status.ignored': 'Ignored',
          'status.categoryDeleted': 'Category deleted',
          'status.failed': 'Classification failed',
          'status.stale': 'Needs reclassification',
          'status.unclassified': 'Unclassified',
          'search.userTag': 'Manually filed',
          'search.aiTag': 'AI classified',
          'preview.aria': 'Conversation preview: {title}',
          'preview.subtitle': 'Plain-text preview · {count} messages',
          'preview.subtitleTruncated': ' (truncated; showing the most recent part)',
          'preview.subtitleIdle': 'Reads and shows only conversation text, without tool output or reasoning',
          'preview.closeAria': 'Close preview',
          'preview.loading': 'Loading archived session…',
          'preview.loadError': 'Could not load preview: {error}',
          'preview.retry': 'Retry',
          'preview.truncatedBanner': 'This session is long; the preview shows only the most recent messages.',
          'preview.emptyTitle': 'No text messages to show',
          'preview.emptyText': 'This archived session contains no plain-text user or assistant messages.',
          'preview.roleUser': 'User',
          'preview.roleAssistant': 'Assistant',
          'preview.close': 'Close',
          'preview.restore': 'Restore',
          'preview.restoreOpen': 'Restore and open',
          'settings.title': 'Archive Room settings',
          'settings.sub': 'Auto-organize is off by default. Turn it on when you want, and choose the interface language, classification input, and model.',
          'settings.closeAria': 'Close settings',
          'settings.languageLabel': 'Interface language',
          'settings.languageAuto': 'Follow DSH',
          'settings.languageZh': 'Chinese',
          'settings.languageEn': 'English',
          'settings.languageHint': 'By default the interface follows DSH. You can also pin it to Chinese or English. After saving, this panel, messages, and the AI classifier\'s output language switch together; existing category names, descriptions, and reasons stay as written.',
          'settings.autoLabel': 'Auto-organize archived sessions',
          'settings.autoHint': 'Off by default. Only after you turn it on will the classifier organize newly archived sessions and sessions whose content changed after re-archiving. Sessions you filed manually are never overwritten automatically. Turning it off only pauses automatic runs; "Send to classifier" still works.',
          'settings.modeLabel': 'Classification input',
          'settings.modeSummary': 'Conversation summary (default; budget adjustable)',
          'settings.modeTitle': 'Session title only (fewest tokens)',
          'settings.modeSummaryHint': 'Sends the session title, workspace name, and a bounded conversation summary to the classifier. When too long, the first user message and the most recent turns are kept.',
          'settings.modeTitleHint': 'Sends only the session title, workspace name, and category list to the classifier; no conversation content is sent. Best when titles are self-explanatory.',
          'settings.budgetLabel': 'Summary character budget',
          'settings.budgetHint': '500–30000 characters, default 5000. Only applies to Conversation summary mode: a larger budget lets the classifier see more of the conversation and uses more tokens. Not used in Session title only mode.',
          'settings.modelLabel': 'Classification model',
          'settings.modelPlaceholder': 'Empty: follow the host default model; or enter provider/model',
          'settings.modelAria': 'Classification model (provider/model)',
          'settings.hostDefault': 'Host default',
          'settings.modelHint': 'Format: provider/model. Leave empty to follow the host current default model. When fixed, an unavailable model fails with an error instead of silently switching to another model.',
          'settings.modelsLoading': 'Loading available host models…',
          'settings.modelsError': 'Could not load the available model list: {error} (you can still enter provider/model manually)',
          'settings.defaultModel': 'Host default: {model}',
          'settings.availableModels': 'Available host models: {detail}',
          'settings.modelCount': '{count} (click one below to fill it in)',
          'settings.modelChipDefault': ' (default)',
          'settings.privacyStrong': 'Privacy:',
          'settings.privacySummary': 'Current input is Conversation summary: the classifier receives the archived session title, workspace name, and plain-text excerpts of the first user message and the most recent turns (bounded by your summary budget, up to 30000 characters, default about 5000; tool calls, tool output, reasoning, and system content are excluded), plus the names and descriptions of existing categories.',
          'settings.privacyTitle': 'Current input is Session title only: the classifier receives only the archived session title, workspace name, and the names and descriptions of existing categories. No conversation content is sent.',
          'settings.privacyTail': 'It does not read other sessions or enter the chat context. All session text and classification records stay on this machine.',
          'settings.saveFailed': 'Save failed: {error}',
          'settings.cancel': 'Cancel',
          'settings.saving': 'Saving…',
          'settings.save': 'Save settings',
          'settings.budgetError': 'Summary budget must be an integer between {min} and {max} characters',
          'cat.created': 'Created category "{name}"',
          'cat.updated': 'Updated category "{name}"',
          'cat.merged': 'Merged "{source}" into "{target}"',
          'cat.deleted': 'Deleted category "{name}"; its sessions returned to Unsorted',
          'cat.manageTitle': 'Manage categories',
          'cat.emptySub': 'No categories yet.',
          'cat.closeManageAria': 'Close category management',
          'cat.noCategories': 'No categories yet',
          'cat.noCategoriesText': 'Create a category to move archived sessions into it. The classifier can also organize sessions automatically from your category descriptions.',
          'cat.new': '+ New category',
          'cat.newTitle': 'New category',
          'cat.newSub': 'Give a kind of archived session a reliable home. The name and description are also shown to the classifier for reference.',
          'cat.closeNewAria': 'Close new category',
          'cat.nameLabel': 'Category name',
          'cat.namePlaceholder': 'e.g. Software development, Daily life, Thesis research',
          'cat.nameHint': '2–48 characters; must not match an existing category (leading/trailing spaces and case are ignored).',
          'cat.descLabel': 'Category description',
          'cat.descPlaceholder': 'What kind of sessions belong in this category? e.g. Writing code, debugging errors, architecture discussions',
          'cat.descHint': '1–240 characters. The clearer it is, the more reliably the classifier can judge.',
          'cat.cancel': 'Cancel',
          'cat.createSubmit': 'Create category',
          'cat.manageSub': 'Renaming or editing the description does not move sessions. Read the notes below before merging or deleting.',
          'cat.pickAria': 'Choose a category to manage',
          'cat.nameHintEdit': '2–48 characters; must not match another category.',
          'cat.descHintEdit': '1–240 characters. This category has {count} archived sessions.',
          'cat.save': 'Save changes',
          'cat.mergeLabel': 'Merge into another category',
          'cat.mergeHint': 'Moves all sessions in this category (including manually filed ones) and its suggestions into the target category, then removes "{name}". The target category keeps its name and description.',
          'cat.noMergeTargets': 'There are no other categories to merge into.',
          'cat.mergeSelectAria': 'Choose the target category for the merge',
          'cat.mergePlaceholder': 'Choose target category…',
          'cat.mergeBtn': 'Merge and remove this category',
          'cat.deleteTitle': 'Delete category',
          'cat.deleteText': 'Deleting clears both manual and AI assignments in this category. Those sessions return to Unsorted and are temporarily protected from auto-classification and from automatically recreating the category until you manually choose "Send to classifier".',
          'cat.deleteBtn': 'Delete category…',
          'cat.deleteConfirm': 'Delete "{name}"? {count} sessions will return to Unsorted.',
          'cat.working': 'Working…',
          'cat.confirmDelete': 'Delete',
          'cat.close': 'Close',
          'hint.previewTitle': 'View conversation preview',
          'hint.workspace': 'Workspace: {name}',
          'hint.recentActivity': 'Last activity: {time}',
          'hint.model': 'Model {model}',
          'hint.reasonLabel': 'Classifier\'s reason',
          'hint.confidenceFoot': 'Confidence {confidence}, below the auto-processing threshold, so this is sent to you for confirmation.',
          'hint.confidenceUnknown': 'not provided',
          'hint.needsConfirm': 'This classification suggestion needs your confirmation.',
          'hint.sameName': 'AI suggested a new category, but a category named "{name}" already exists. Accepting files the session into that existing category instead of creating a duplicate.',
          'hint.newLead': 'AI suggested a new category. You can edit the name and description before deciding whether to accept:',
          'hint.newNameLabel': 'New category name',
          'hint.newDescLabel': 'New category description',
          'hint.newFieldsHint': 'Name 2–48 characters, description 1–240 characters. If the name matches an existing category, the session is filed into that category instead.',
          'hint.acceptInto': 'Accept and file into "{name}"',
          'hint.acceptNew': 'Accept and create category',
          'hint.ignore': 'Ignore suggestion',
          'hint.viewPreview': 'View preview',
          'hint.orExisting': 'Or skip creating a category and file it into an existing one:',
          'hint.chooseExistingAria': 'Choose an existing category',
          'hint.chooseExisting': 'Choose existing category…',
          'hint.moveToChosen': 'File into selected category',
          'hint.suggestedLead': 'AI suggests filing this session into:',
          'hint.categoryMissing': ' (category no longer exists)',
          'hint.originalMissing': ' (the original category no longer exists; choose another)',
          'hint.acceptTarget': 'File into on accept:',
          'hint.noCategories': 'No categories yet',
          'hint.chooseTarget': 'Choose a category to move into…',
          'hint.acceptMove': 'Accept and move to selected category',
          'hint.accept': 'Accept suggestion',
          'session.manualReason': 'Manually filed',
          'session.reasonLabel': 'Classification reason',
          'session.sourceUser': 'Source: manually filed',
          'session.sourceAi': 'Source: AI classified',
          'session.sourceAiConfidence': 'Source: AI classified · confidence {confidence}',
          'session.model': 'Model {model}',
          'session.categoryFoot': 'Category: {name}',
          'session.inboxReason': 'Why it is unsorted',
          'session.aiUnsure': 'The classifier was not confident enough to file it directly, so it is here for you to handle.',
          'session.statusLabel': 'Status',
          'session.staleText': 'The archived session content changed, so the previous AI classification is out of date and is waiting to be reclassified.',
          'session.lastFiled': 'Previously filed in: {name}',
          'session.lastModel': 'Previous model {model}',
          'session.heldIgnored': 'You ignored its classification suggestion earlier, so it will no longer be auto-organized.',
          'session.heldDeleted': 'Its previous category was deleted, so it returned to Unsorted and is temporarily protected from auto-classification and automatic category recreation.',
          'session.retryHint': 'To let the classifier try again, choose "Reclassify".',
          'session.retryIn': 'Auto-retry in about {wait}.',
          'session.retrySoon': 'Auto-retry is about to run.',
          'session.retryStopped': 'Automatic retries have stopped. Check the model in Settings, or reclassify manually.',
          'session.failedReason': 'Failure reason',
          'session.attempts': '{error} (attempt {count})',
          'session.queuedText': 'Sent to the classifier and waiting in the queue to read the session.',
          'session.classifyingText': 'The classifier is reading the session and deciding which category it belongs to.',
          'session.unclassifiedAuto': 'Not classified yet; it will be sent to the classifier automatically.',
          'session.unclassifiedManual': 'Auto-organize is off, so this session has not been classified. Choose "Send to classifier" to run it manually, or enable auto-organize in Settings.',
          'session.queuedBtn': 'Queued…',
          'session.classifyingBtn': 'Classifying…',
          'session.sendClassifier': 'Send to classifier',
          'session.reclassify': 'Reclassify',
          'session.sendTitle': 'Send to the classifier now',
          'session.reclassifyTitle': 'Clear the current assignment or hold and let the classifier decide again',
          'session.restore': 'Restore',
          'session.restoreOpen': 'Restore and open',
          'session.moveTo': 'Move to category',
          'session.moveAria': 'Move "{title}" to a category',
          'session.noCategories': 'No categories',
          'session.movePlaceholder': 'Move to category…',
          'session.viewPreview': 'View preview',
          'toast.ignored': 'Suggestion ignored; it will not be auto-classified again',
          'toast.closed': 'Dismiss notification',
          'main.subSnapshot': '{archived} archived · {classified} classified · {auto}',
          'main.autoOn': 'Auto-organize on',
          'main.autoOff': 'AI auto-organize off',
          'main.subIntro': 'Organize and manage archived sessions. AI auto-organize is off by default and can be enabled when needed.',
          'main.autoToggleTitle': 'Toggle auto-organize (affects automatic runs only; sending to the classifier manually is always available)',
          'main.autoLabelOn': 'Auto-organize: on',
          'main.autoLabelOff': 'Auto-organize: off',
          'main.refreshTitle': 'Reload Archive Room state',
          'main.refresh': 'Refresh',
          'main.settings': 'Settings',
          'main.allArchived': 'All archived',
          'main.hints': 'Needs review',
          'main.inbox': 'Unsorted',
          'main.hintsTitle': 'Suggestions to review',
          'main.inboxTitle': 'Unsorted',
          'main.categoryTitle': 'Category · {name}',
          'main.categoryPlain': 'Category',
          'main.navAria': 'Archive category navigation',
          'main.categoriesLabel': 'Categories',
          'main.dragHint': 'Drag ⋮⋮ to reorder categories',
          'main.noCategories': 'No categories yet. Create one, or let the classifier create one when it decides a new category is needed.',
          'main.manageCategories': 'Manage categories',
          'main.manageCategoryAria': 'Manage category "{name}"',
          'main.manageCategoryTitle': 'Manage this category',
          'main.dragCategoryAria': 'Drag to reorder category "{name}"; once focused, use the up and down arrow keys to move it',
          'main.dragCategoryTitle': 'Drag to reorder categories (focus, then use ↑ ↓ to move)',
          'main.refreshFailed': 'Failed to refresh Archive Room state: {error}. Showing the last data received.',
          'main.readOnlyBanner': 'The Archive Room state file is protected as read-only: {issue}. Archived sessions can still be viewed and restored, but classification, moves, and category changes cannot be saved right now.',
          'main.readOnlyFallback': 'neither the primary file nor its backup is readable',
          'main.serviceIssue': 'Archive Room service is temporarily unavailable: {issue}',
          'main.missingSessions': '{count} archived sessions cannot be read right now (their logs may be missing or damaged). They will not be classified or removed automatically.',
          'main.skippedPrefix': 'Automatically skipped {pieces}: they stay archived but are excluded from classification and the list.',
          'main.skippedSubagent': '{count} subagent sessions',
          'main.skippedBlank': '{count} empty sessions with no conversation',
          'main.listSeparator': ', ',
          'main.pausedBanner': 'AI auto-organize is off: newly archived sessions, or sessions whose content changed after re-archiving, stay in Unsorted and the classifier does not run automatically. You can use "Send to classifier" at any time, or choose an input and enable auto-organize in Settings.',
          'main.enableAuto': 'Enable auto-organize',
          'main.emptyNoArchivedTitle': 'No archived sessions yet',
          'main.emptyNoArchivedText': 'Choose Archive from a session\'s "More actions" menu in the sidebar and it will appear here. Archiving does not delete the conversation; you can restore it at any time.',
          'main.emptySearchTitle': 'No matching sessions',
          'main.emptySearchText': 'No sessions match "{query}". Try another keyword or clear the search box.',
          'main.emptyHintsTitle': 'No suggestions to review',
          'main.emptyHintsText': 'The classifier only leaves items here when it is unsure. Nothing needs your confirmation right now.',
          'main.emptyInboxTitle': 'Unsorted is empty',
          'main.emptyInboxText': 'Sessions that have not been classified, or that ended up here for another reason, appear here. You can send them to the classifier manually.',
          'main.emptyCategoryTitle': 'No sessions in this category yet',
          'main.emptyCategoryText': 'Move archived sessions into it, or send sessions from Unsorted to the classifier to be filed by the category descriptions.',
          'main.loading': 'Opening Archive Room…',
          'main.openFailed': 'Could not open Archive Room: {error}',
          'main.allSummary': '{archived} archived · {classified} classified · {hints} to review · {inbox} unsorted',
          'main.classifierHint': 'The classifier files sessions based on category descriptions',
          'main.searchPlaceholder': 'Search titles, workspaces, or reasons…',
          'main.searchAria': 'Search archived sessions',
          'main.foundCount': '{count} found',
          'main.showingCount': 'Showing {count}',
          'main.workingActive': 'Classifier working · classifying',
          'main.workingQueued': 'Classifier working · {count} queued',
          'main.requeueInboxTitle': 'Process only unsorted sessions that are not ignored or protected and have no pending suggestion',
          'main.requeueInbox': 'Triage unsorted',
          'main.requeueInboxBusy': 'Working…',
          'toast.restored': 'Restored to the session sidebar',
          'toast.restoreNoUi': 'Session restored, but it could not be opened automatically: the host provides no API to open sessions',
          'toast.restoredOpened': 'Session restored and opened',
          'toast.restoreOpenFailed': 'Session restored, but it could not be opened automatically: {error}',
          'toast.requeued': 'Sent to the classifier for another look',
          'toast.assigned': 'Moved to "{name}"',
          'toast.assignedChosen': 'selected category',
          'toast.acceptedNew': 'Suggestion accepted; created new category "{name}"',
          'toast.acceptedInto': 'Suggestion accepted; filed into "{name}"',
          'toast.acceptedDone': 'Suggestion accepted and classification complete',
          'toast.requeuedCount': 'Sent {count} unsorted sessions to the classifier',
          'toast.requeuedNone': 'No unsorted sessions need attention',
          'toast.autoPaused': 'Auto-organize paused',
          'toast.autoEnabled': 'Auto-organize enabled',
          'toast.settingsSaved': 'Settings saved',
          'toast.orderSaved': 'Category order saved',
          'error.network': 'Could not reach the Archive Room API: {detail}',
          'error.http': 'Request failed (HTTP {status})',
        },
      };

      let localeRuntime = null;
      let boundTranslate = null;
      let languagePreference = 'auto';
      let activeLocale = detectLocale();

      function normalizeLocaleTag(tag) {
        return String(tag || '').trim().toLowerCase().startsWith('zh') ? 'zh' : 'en';
      }

      function detectLocale() {
        try {
          if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) {
            return normalizeLocaleTag(document.documentElement.lang);
          }
          if (typeof navigator !== 'undefined' && navigator.language) return normalizeLocaleTag(navigator.language);
        } catch (error) { /* ignore */ }
        return 'en';
      }

      function readRuntimeLocale() {
        try {
          if (localeRuntime && typeof localeRuntime.getSnapshot === 'function') {
            const snapshot = localeRuntime.getSnapshot();
            if (snapshot && snapshot.active) return normalizeLocaleTag(snapshot.active);
          }
        } catch (error) { /* ignore */ }
        return detectLocale();
      }

      function renderTemplate(template, params) {
        if (!params) return template;
        return template.replace(/\{(\w+)\}/g, function (match, name) {
          return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
        });
      }

      function effectiveDisplayLocale(hostLocale) {
        if (languagePreference === 'zh' || languagePreference === 'en') return languagePreference;
        return hostLocale;
      }

      /** 应用服务端保存的语言偏好：auto 跟随 DSH，zh / en 手动固定。 */
      function applyLanguagePreference(language) {
        languagePreference = language === 'zh' || language === 'en' ? language : 'auto';
        activeLocale = effectiveDisplayLocale(readRuntimeLocale());
        return languagePreference;
      }

      function T(key, params) {
        if (languagePreference === 'auto' && typeof boundTranslate === 'function') {
          try {
            const value = boundTranslate(key, params);
            if (typeof value === 'string' && value !== key) return value;
          } catch (error) { /* fall through to local dictionary */ }
        }
        const dict = MESSAGES[activeLocale] || MESSAGES.en;
        const template = typeof dict[key] === 'string' ? dict[key] : (typeof MESSAGES.en[key] === 'string' ? MESSAGES.en[key] : key);
        return renderTemplate(template, params);
      }

      function currentDisplayLocale() {
        activeLocale = effectiveDisplayLocale(readRuntimeLocale());
        return activeLocale;
      }

      /** 请求头始终上报宿主语言；手动偏好由服务端与本地词典一起覆盖。 */
      function currentRequestLocale() {
        const host = readRuntimeLocale();
        activeLocale = effectiveDisplayLocale(host);
        return host;
      }

      /* ------------------------------------------------------------ helpers */
      async function apiRequest(path, options) {
        const opts = options || {};
        const method = opts.method || 'GET';
        const headers = {};
        headers[LOCALE_HEADER] = currentRequestLocale();
        const init = { method: method, headers: headers, credentials: 'same-origin' };
        if (method !== 'GET') {
          headers['content-type'] = 'application/json';
          headers[PLUGIN_HEADER] = PACKAGE_ID;
          if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
        }
        let response;
        try { response = await fetch(API_BASE + path, init); }
        catch (error) {
          const wrapped = new Error(T('error.network', { detail: error && error.message ? error.message : String(error) }));
          wrapped.code = 'NETWORK_ERROR';
          throw wrapped;
        }
        let payload = null;
        try { payload = await response.json(); } catch (error) { payload = null; }
        if (!response.ok || !payload || payload.ok !== true) {
          const info = payload && payload.error ? payload.error : null;
          const message = info && info.message ? info.message : T('error.http', { status: response.status });
          const wrapped = new Error(message);
          wrapped.code = info && info.code ? info.code : ('HTTP_' + response.status);
          wrapped.status = response.status;
          throw wrapped;
        }
        return payload.data;
      }

      function confidenceText(value) {
        if (typeof value !== 'number' || value < 0 || value > 1) return '';
        return Math.round(value * 100) + '%';
      }

      function formatRelativeTime(value, now) {
        const ts = Number(value);
        if (!Number.isFinite(ts) || ts <= 0) return T('time.unknown');
        const current = Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : Date.now();
        const diff = Math.max(0, current - ts);
        if (diff < 60000) return T('time.justNow');
        if (diff < 3600000) return T('time.minutesAgo', { n: Math.floor(diff / 60000) });
        if (diff < 86400000) return T('time.hoursAgo', { n: Math.floor(diff / 3600000) });
        if (diff < 7 * 86400000) return T('time.daysAgo', { n: Math.floor(diff / 86400000) });
        const date = new Date(ts);
        const nowDate = new Date(current);
        const lang = currentDisplayLocale();
        const sameYear = date.getFullYear() === nowDate.getFullYear();
        try {
          const formatter = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', sameYear
            ? { month: 'short', day: 'numeric' }
            : { year: 'numeric', month: 'short', day: 'numeric' });
          return formatter.format(date);
        } catch (error) {
          const month = date.getMonth() + 1;
          const day = date.getDate();
          return sameYear ? (month + '/' + day) : (date.getFullYear() + '/' + month + '/' + day);
        }
      }

      function formatWait(ms) {
        const total = Math.max(0, Math.round(Number(ms) / 1000));
        if (total < 60) return T('time.seconds', { n: total });
        const minutes = Math.round(total / 60);
        if (minutes < 60) return T('time.minutes', { n: minutes });
        return T('time.hours', { n: Math.round(minutes / 60) });
      }

      function localizedReasonText(value) {
        if (!value) return '';
        if (value === 'manual' || value === '\u624b\u52a8\u5f52\u7c7b') return T('session.manualReason');
        return value;
      }

      function statusInfo(item) {
        const status = item && item.status;
        if (status === 'classified') return { text: item.origin === 'user' ? T('status.classifiedUser') : T('status.classifiedAi'), tone: item.origin === 'user' ? 'business' : 'success' };
        if (status === 'hint') return { text: T('status.hint'), tone: 'warn' };
        if (status === 'inbox') return { text: T('status.inbox'), tone: 'neutral' };
        if (status === 'queued') return { text: T('status.queued'), tone: 'neutral' };
        if (status === 'classifying') return { text: T('status.classifying'), tone: 'business' };
        if (status === 'held') return { text: item.hold && item.hold.reason === 'ignored' ? T('status.ignored') : T('status.categoryDeleted'), tone: 'muted' };
        if (status === 'failed') return { text: T('status.failed'), tone: 'error' };
        if (status === 'stale') return { text: T('status.stale'), tone: 'warn' };
        return { text: T('status.unclassified'), tone: 'muted' };
      }

      function filterSessions(sessions, options) {
        const list = Array.isArray(sessions) ? sessions : [];
        const opts = options || {};
        const view = opts.view || 'all';
        const query = String(opts.query || '').trim().toLowerCase();
        const categories = Array.isArray(opts.categories) ? opts.categories : [];
        const categoryMap = {};
        categories.forEach(function (category) { categoryMap[category.id] = category; });
        return list.filter(function (item) {
          if (view === 'hints' && item.status !== 'hint') return false;
          if (view === 'inbox' && (item.status === 'classified' || item.status === 'hint')) return false;
          if (view.indexOf('category:') === 0) {
            const id = view.slice('category:'.length);
            if (item.status !== 'classified' || item.categoryId !== id) return false;
          }
          if (query) {
            const category = categoryMap[item.categoryId];
            const parts = [
              item.title, item.workspace, item.reason, item.model,
              category && category.name,
              item.origin === 'user' ? T('search.userTag') : T('search.aiTag'),
              item.hint && item.hint.reason,
              item.hint && item.hint.newCategory && item.hint.newCategory.name,
              item.hint && item.hint.newCategory && item.hint.newCategory.description,
              item.failure && item.failure.lastError,
              item.hold && item.hold.reason === 'ignored' ? T('status.ignored') : (item.hold ? T('status.categoryDeleted') : ''),
            ];
            const haystack = parts.filter(Boolean).join(' ').toLowerCase();
            if (haystack.indexOf(query) < 0) return false;
          }
          return true;
        });
      }

      function reorderCategoryIds(ids, sourceId, targetId, after) {
        if (!Array.isArray(ids) || sourceId === targetId) return null;
        const from = ids.indexOf(sourceId);
        if (from < 0 || ids.indexOf(targetId) < 0) return null;
        const next = ids.slice();
        next.splice(from, 1);
        const targetIndex = next.indexOf(targetId);
        next.splice(targetIndex + (after ? 1 : 0), 0, sourceId);
        return next.every(function (id, index) { return id === ids[index]; }) ? null : next;
      }

      function shiftCategoryId(ids, sourceId, delta) {
        if (!Array.isArray(ids) || (delta !== -1 && delta !== 1)) return null;
        const from = ids.indexOf(sourceId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= ids.length) return null;
        const next = ids.slice();
        next.splice(from, 1);
        next.splice(to, 0, sourceId);
        return next;
      }

      function normalizeCategoryName(raw) {
        if (typeof raw !== 'string') return '';
        return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
      }

      function parseSummaryBudget(raw) {
        const text = String(raw === undefined || raw === null ? '' : raw).trim();
        if (!/^\d+$/.test(text)) return null;
        const value = Number(text);
        if (!Number.isInteger(value) || value < SUMMARY_BUDGET_MIN || value > SUMMARY_BUDGET_MAX) return null;
        return value;
      }

      function findSameNameCategory(categories, name) {
        const key = normalizeCategoryName(name).toLowerCase();
        if (!key || !Array.isArray(categories)) return null;
        return categories.find(function (category) { return category && normalizeCategoryName(category.name).toLowerCase() === key; }) || null;
      }

      function hintKey(item) {
        const hint = item.hint || {};
        return [item.id, hint.kind || '', hint.kind === 'new' && hint.newCategory ? hint.newCategory.name : '', hint.categoryId || '', hint.reason || '', hint.confidence == null ? '' : hint.confidence].join('|');
      }

      function getService(ctx, name) {
        if (!ctx) return null;
        try { if (ctx[name]) return ctx[name]; } catch (error) { /* ignore */ }
        try { if (typeof ctx.get === 'function') return ctx.get(name); } catch (error) { /* ignore */ }
        return null;
      }

      /* ------------------------------------------------------------- icons */
      function ArchiveIcon(props) {
        const size = props && props.size ? props.size : 18;
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
          h('rect', { x: '3.5', y: '4', width: '17', height: '4', rx: '1' }),
          h('path', { d: 'M5.5 8v10.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V8' }),
          h('path', { d: 'M10 12.5h4' })
        );
      }

      function SidebarIcon() {
        return h('span', { className: 'dsar-sideIconWrap', 'aria-hidden': 'true' }, h(ArchiveIcon, { size: 18 }));
      }

      /* -------------------------------------------------------------- styles */
      const CSS_TEXT = [
        '.dsar-root{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#f7f8fa);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit;font-size:13px;line-height:1.5;overflow:hidden}',
        '.dsar-root *,.dsar-root *::before,.dsar-root *::after{box-sizing:border-box}',
        '.dsar-root button,.dsar-root input,.dsar-root select,.dsar-root textarea{font-family:inherit}',
        '.dsar-sideIconWrap{display:inline-flex;align-items:center;justify-content:center;color:currentColor}',
        '.dsar-top{flex:none;padding:16px clamp(14px,2.4vw,26px) 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-1,#fff)}',
        '.dsar-topInner{max-width:1180px;margin:0 auto;display:flex;flex-direction:column;gap:10px;min-width:0}',
        '.dsar-topRow{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 16px}',
        '.dsar-heading{display:flex;align-items:center;gap:11px;min-width:0}',
        '.dsar-mark{width:40px;height:40px;flex:none;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-state-business-primary,#2563eb);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 12%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 20%,transparent)}',
        '.dsar-title{margin:0;font-size:21px;font-weight:650;letter-spacing:.2px;line-height:1.3;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sub{margin:2px 0 0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-topActions{display:flex;flex-wrap:wrap;align-items:center;gap:7px}',
        '.dsar-body{flex:1;min-height:0;display:grid;grid-template-columns:232px minmax(0,1fr);overflow:hidden}',
        '.dsar-side{display:flex;flex-direction:column;gap:8px;padding:14px 11px 18px;overflow-y:auto;border-right:1px solid var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-1,#fff);min-height:0}',
        '.dsar-sideGroup{display:flex;flex-direction:column;gap:3px;min-width:0}',
        '.dsar-sideLabel{font-size:11.5px;font-weight:600;letter-spacing:.4px;color:var(--dsw-alias-label-tertiary,#7b8491);padding:8px 8px 2px;display:flex;justify-content:space-between;align-items:center;gap:6px}',
        '.dsar-sideHint{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#7b8491);padding:0 8px;margin-top:-4px}',
        '.dsar-sideRow{display:flex;align-items:center;gap:2px;min-width:0;position:relative;border-radius:8px}',
        '.dsar-sideRowDragging{opacity:.42}',
        '.dsar-sideRowDropBefore::before,.dsar-sideRowDropAfter::after{content:"";position:absolute;left:3px;right:3px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary,#2563eb);pointer-events:none;z-index:2}',
        '.dsar-sideRowDropBefore::before{top:-2.5px}',
        '.dsar-sideRowDropAfter::after{bottom:-2.5px}',
        '.dsar-dragHandle{appearance:none;flex:none;width:15px;height:26px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary,#7b8491);font:inherit;font-size:12px;line-height:26px;letter-spacing:-3px;text-align:center;cursor:grab;user-select:none;opacity:.58;display:inline-flex;align-items:center;justify-content:center;transition:opacity .12s,background .12s}',
        '.dsar-dragHandle:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7))}',
        '.dsar-dragHandle:active{cursor:grabbing}',
        '.dsar-dragHandle:focus-visible{opacity:1;outline:2px solid var(--dsw-alias-state-business-primary,#2563eb);outline-offset:1px}',
        '.dsar-sideItem{appearance:none;flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470);font:inherit;font-size:13px;line-height:1.35;text-align:left;cursor:pointer;padding:7px 9px;border-radius:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;transition:background .12s,color .12s}',
        '.dsar-sideItem:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7));color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sideItemActive{background:var(--dsw-alias-interactive-bg-active,color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 12%,transparent));color:var(--dsw-alias-state-business-primary,#2563eb);font-weight:600}',
        '.dsar-sideItemActive:hover{background:var(--dsw-alias-interactive-bg-active,color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 14%,transparent));color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-sideItemLabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
        '.dsar-countPill{flex:none;min-width:20px;text-align:center;padding:0 6px;height:18px;line-height:18px;border-radius:999px;font-size:11px;font-weight:500;color:var(--dsw-alias-label-tertiary,#7b8491);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-sideItemActive .dsar-countPill{color:inherit;background:color-mix(in srgb,currentColor 12%,transparent)}',
        '.dsar-iconBtn{appearance:none;flex:none;width:26px;height:26px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#7b8491);border-radius:6px;cursor:pointer;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}',
        '.dsar-iconBtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7));color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-sideEmpty{padding:5px 9px 8px;font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.55}',
        '.dsar-sideFoot{margin-top:auto;padding-top:10px;display:flex;flex-direction:column;gap:6px}',
        '.dsar-sideAdd{width:100%;justify-content:center}',
        '.dsar-main{min-width:0;min-height:0;overflow-y:auto;padding:16px clamp(14px,2.4vw,26px) 36px;background:var(--dsw-alias-bg-base,#f7f8fa)}',
        '.dsar-mainInner{max-width:980px;margin:0 auto;display:flex;flex-direction:column;gap:11px;min-width:0}',
        '.dsar-btn{appearance:none;font:inherit;font-size:12.5px;line-height:1.4;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:6px 11px;min-height:32px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .12s,border-color .12s,opacity .12s}',
        '.dsar-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f2f4f7))}',
        '.dsar-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,var(--dsw-alias-bg-layer-2,#eef0f3))}',
        '.dsar-btn:disabled{opacity:.48;cursor:not-allowed}',
        '.dsar-btnPrimary{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:var(--dsw-alias-state-business-primary,#2563eb);color:#fff;font-weight:600}',
        '.dsar-btnPrimary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary,#2563eb);filter:brightness(1.06)}',
        '.dsar-btnPrimary:active:not(:disabled){background:var(--dsw-alias-state-business-primary,#2563eb);filter:brightness(.95)}',
        '.dsar-btnDanger{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 40%,transparent)}',
        '.dsar-btnDanger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 9%,transparent)}',
        '.dsar-btnGhost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470)}',
        '.dsar-btnSm{min-height:28px;padding:3px 9px;font-size:12px;border-radius:7px}',
        '.dsar-btnWarnOn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 45%,transparent);color:var(--dsw-alias-state-warn-primary,#b45309);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 8%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-statusDot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none;background:var(--dsw-alias-state-success-primary,#16a34a)}',
        '.dsar-statusDot.dsar-off{background:var(--dsw-alias-state-warn-primary,#b45309)}',
        '.dsar-root button:focus-visible,.dsar-root input:focus-visible,.dsar-root select:focus-visible,.dsar-root textarea:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#2563eb);outline-offset:2px}',
        '.dsar-input,.dsar-select,.dsar-textarea{box-sizing:border-box;width:100%;min-height:32px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:5px 9px;font:inherit;font-size:12.5px;line-height:1.5}',
        '.dsar-input::placeholder,.dsar-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#7b8491);opacity:.9}',
        '.dsar-textarea{resize:vertical;min-height:58px}',
        '.dsar-select{appearance:auto;cursor:pointer;padding-right:6px;max-width:210px;text-overflow:ellipsis}',
        '.dsar-select:disabled{cursor:not-allowed;opacity:.55}',
        '.dsar-banner{border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-radius:10px;padding:9px 11px;font-size:12.5px;line-height:1.6;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;overflow-wrap:anywhere;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-bannerBody{flex:1;min-width:0}',
        '.dsar-banner-err{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-info{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 6%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-banner-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}',
        '.dsar-searchWrap{flex:1 1 240px;min-width:160px;max-width:520px}',
        '.dsar-searchInput{width:100%}',
        '.dsar-toolCount{font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);white-space:nowrap}',
        '.dsar-working{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-state-business-primary,#2563eb);white-space:nowrap}',
        '.dsar-spinner{width:11px;height:11px;border-radius:50%;border:2px solid color-mix(in srgb,currentColor 25%,transparent);border-top-color:currentColor;display:inline-block;animation:dsarSpin .8s linear infinite;flex:none}',
        '@keyframes dsarSpin{to{transform:rotate(360deg)}}',
        '.dsar-list{display:flex;flex-direction:column;gap:9px;min-width:0}',
        '.dsar-card{display:flex;flex-direction:column;gap:9px;min-width:0;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:12px;padding:12px 14px 11px;background:var(--dsw-alias-bg-layer-1,#fff);transition:border-color .12s}',
        '.dsar-card:hover{border-color:var(--dsw-alias-border-l4,#c5ccd6)}',
        '.dsar-card-hint{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 38%,var(--dsw-alias-border-l2,#e3e6ea));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 4%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-cardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0}',
        '.dsar-cardTitleWrap{min-width:0;flex:1}',
        '.dsar-cardTitleBtn{appearance:none;padding:0;margin:0;border:0;background:none;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:14.5px;font-weight:600;line-height:1.45;text-align:left;cursor:pointer;word-break:break-word;overflow-wrap:anywhere}',
        '.dsar-cardTitleBtn:hover{color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-badge{display:inline-flex;align-items:center;gap:4px;flex:none;padding:1px 8px;border-radius:999px;font-size:11px;line-height:18px;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#d8dde4);color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-badge-business{color:var(--dsw-alias-state-business-primary,#2563eb);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 10%,transparent)}',
        '.dsar-badge-success{color:var(--dsw-alias-state-success-primary,#16a34a);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 10%,transparent)}',
        '.dsar-badge-warn{color:var(--dsw-alias-state-warn-primary,#b45309);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 11%,transparent)}',
        '.dsar-badge-error{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 10%,transparent)}',
        '.dsar-badge-muted{color:var(--dsw-alias-label-tertiary,#7b8491);border-color:var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
        '.dsar-cardMeta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 7px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491);min-width:0}',
        '.dsar-metaDot{color:var(--dsw-alias-label-caption,#a0a8b4)}',
        '.dsar-metaPart{overflow-wrap:anywhere;max-width:100%}',
        '.dsar-metaStrong{color:var(--dsw-alias-label-secondary,#5c6470);font-weight:500}',
        '.dsar-reason{display:flex;flex-direction:column;gap:3px;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f5f6f8);border-radius:8px;padding:7px 9px;overflow-wrap:anywhere;min-width:0}',
        '.dsar-reasonLine{display:flex;gap:6px;align-items:flex-start;min-width:0}',
        '.dsar-reasonLabel{flex:none;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491);padding-top:1px}',
        '.dsar-reasonText{flex:1;min-width:0;word-break:break-word}',
        '.dsar-reasonFoot{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.5;overflow-wrap:anywhere}',
        '.dsar-cardActions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
        '.dsar-cardActions .dsar-select{max-width:176px;min-height:28px;height:28px;padding-top:0;padding-bottom:0;font-size:12px;flex:0 1 auto}',
        '.dsar-hintBox{border-top:1px dashed var(--dsw-alias-border-l2,#d8dde4);padding-top:9px;display:flex;flex-direction:column;gap:8px;min-width:0}',
        '.dsar-hintLead{font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary,#1f2328);overflow-wrap:anywhere}',
        '.dsar-hintLead strong{font-weight:600}',
        '.dsar-hintRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}',
        '.dsar-hintRow .dsar-select{flex:0 1 240px;max-width:100%}',
        '.dsar-hintEditGrid{display:grid;grid-template-columns:minmax(0,190px) minmax(0,1fr);gap:8px;align-items:start}',
        '@media (max-width:640px){.dsar-hintEditGrid{grid-template-columns:minmax(0,1fr)}}',
        '.dsar-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
        '.dsar-fieldLabel{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-fieldHint{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#7b8491);overflow-wrap:anywhere}',
        '.dsar-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;border:1px dashed var(--dsw-alias-border-l2,#d8dde4);border-radius:14px;padding:42px 18px;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-1,#fff)}',
        '.dsar-emptyIcon{color:var(--dsw-alias-label-caption,#a0a8b4);margin-bottom:2px}',
        '.dsar-emptyTitle{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-emptyText{font-size:12.5px;line-height:1.65;max-width:460px;overflow-wrap:anywhere}',
        '.dsar-center{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:56px 18px;color:var(--dsw-alias-label-secondary,#5c6470);text-align:center}',
        '.dsar-overlay{position:fixed;inset:0;z-index:1000;background:rgba(15,23,42,.38);display:flex;align-items:center;justify-content:center;padding:18px}',
        '.dsar-drawerOverlay{align-items:stretch;justify-content:flex-end;padding:0}',
        '.dsar-modal{width:min(560px,100%);max-height:min(88vh,760px);overflow-y:auto;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-radius:14px;padding:17px 18px 16px;box-shadow:0 18px 48px rgba(0,0,0,.28);display:flex;flex-direction:column;gap:12px;min-width:0}',
        '.dsar-modalWide{width:min(700px,100%)}',
        '.dsar-modalSettings{max-height:100%;overflow:hidden;padding-bottom:0}',
        '.dsar-modalSettings>.dsar-modalHead{flex:none}',
        '.dsar-modalHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
        '.dsar-modalTitle{margin:0;font-size:16px;font-weight:650;line-height:1.4;overflow-wrap:anywhere}',
        '.dsar-modalSub{margin:3px 0 0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-modalFoot{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding-top:2px}',
        '.dsar-divider{height:1px;background:var(--dsw-alias-border-l2,#e3e6ea);margin:1px 0;flex:none}',
        '.dsar-formStack{display:flex;flex-direction:column;gap:11px;min-width:0}',
        '.dsar-formLayout{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden}',
        '.dsar-formScroll{display:flex;flex-direction:column;gap:11px;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 4px 12px 0;margin-right:-4px}',
        '.dsar-formBottom{flex:none;display:flex;flex-direction:column;gap:9px;padding:11px 0 15px;border-top:1px solid var(--dsw-alias-border-l2,#e3e6ea);background:var(--dsw-alias-bg-layer-1,#fff)}',
        '.dsar-switchRow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}',
        '.dsar-switch{appearance:none;width:42px;height:24px;flex:none;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-2,#e9edf2);cursor:pointer;padding:0;position:relative;margin-top:2px;transition:background .15s,border-color .15s}',
        '.dsar-switch::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-label-secondary,#5c6470);transition:left .15s,background .15s}',
        '.dsar-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-switch[aria-checked="true"]::after{left:20px;background:#fff}',
        '.dsar-switch:disabled{opacity:.5;cursor:not-allowed}',
        '.dsar-privacy{border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:9px 11px;font-size:12px;line-height:1.68;color:var(--dsw-alias-label-secondary,#5c6470);background:var(--dsw-alias-bg-layer-2,#f5f6f8);overflow-wrap:anywhere}',
        '.dsar-privacy strong{color:var(--dsw-alias-label-primary,#1f2328);font-weight:600}',
        '.dsar-modelChips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}',
        '.dsar-modelChip{appearance:none;border:1px solid var(--dsw-alias-border-l2,#d8dde4);background:var(--dsw-alias-bg-layer-2,#f5f6f8);color:var(--dsw-alias-label-secondary,#5c6470);border-radius:7px;padding:2px 7px;font-size:11.5px;line-height:1.6;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dsar-modelChip:hover{border-color:var(--dsw-alias-state-business-primary,#2563eb);color:var(--dsw-alias-state-business-primary,#2563eb)}',
        '.dsar-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}',
        '.dsar-drawer{width:min(580px,100vw);height:100%;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-left:1px solid var(--dsw-alias-border-l2,#d8dde4);box-shadow:-12px 0 36px rgba(0,0,0,.22);display:flex;flex-direction:column;min-width:0;animation:dsarSlide .16s ease-out}',
        '@keyframes dsarSlide{from{transform:translateX(26px);opacity:.55}to{transform:translateX(0);opacity:1}}',
        '.dsar-drawerHead{flex:none;padding:15px 18px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
        '.dsar-drawerTitleWrap{min-width:0}',
        '.dsar-drawerTitle{margin:0;font-size:15.5px;font-weight:650;line-height:1.45;overflow-wrap:anywhere}',
        '.dsar-drawerSub{margin:3px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary,#7b8491);line-height:1.5}',
        '.dsar-drawerBody{flex:1;min-height:0;overflow-y:auto;padding:13px 18px;display:flex;flex-direction:column;gap:9px}',
        '.dsar-drawerFoot{flex:none;padding:10px 18px 14px;border-top:1px solid var(--dsw-alias-border-l2,#e3e6ea);display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}',
        '.dsar-msg{min-width:0;max-width:100%;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:8px 11px;background:var(--dsw-alias-bg-layer-2,#f5f6f8)}',
        '.dsar-msg-user{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 7%,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-msgRole{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491);margin-bottom:3px}',
        '.dsar-msgText{margin:0;white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.68;color:var(--dsw-alias-label-primary,#1f2328)}',
        '.dsar-manageGrid{display:grid;grid-template-columns:minmax(0,168px) minmax(0,1fr);gap:12px;min-width:0}',
        '@media (max-width:640px){.dsar-manageGrid{grid-template-columns:minmax(0,1fr)}}',
        '.dsar-catPicker{display:flex;flex-direction:column;gap:3px;max-height:270px;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2,#e3e6ea);border-radius:10px;padding:5px;background:var(--dsw-alias-bg-layer-2,#f5f6f8);min-width:0}',
        '.dsar-catPick{appearance:none;flex:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5c6470);text-align:left;border-radius:7px;padding:6px 8px;font:inherit;font-size:12.5px;line-height:1.4;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}',
        '.dsar-catPick:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1,#fff))}',
        '.dsar-catPickActive{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,#e3e6ea)}',
        '.dsar-catPickName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
        '.dsar-managePane{min-width:0;display:flex;flex-direction:column;gap:10px}',
        '.dsar-dangerZone{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 35%,transparent);border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:7px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 4%,transparent)}',
        '.dsar-dangerTitle{font-size:12.5px;font-weight:600;color:var(--dsw-alias-state-error-primary,#dc2626)}',
        '.dsar-dangerText{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#5c6470);overflow-wrap:anywhere}',
        '.dsar-toast{position:fixed;right:20px;bottom:20px;z-index:3000;max-width:min(460px,calc(100vw - 28px));display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,#d8dde4);border-left:3px solid var(--dsw-alias-state-business-primary,#2563eb);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 10px 28px rgba(0,0,0,.2);font-size:12.5px;line-height:1.6;overflow-wrap:anywhere}',
        '.dsar-toast-ok{border-left-color:var(--dsw-alias-state-success-primary,#16a34a)}',
        '.dsar-toast-err{border-left-color:var(--dsw-alias-state-error-primary,#dc2626)}',
        '.dsar-toastText{flex:1;min-width:0}',
        '.dsar-srOnly{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
        '@media (max-width:760px){.dsar-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.dsar-side{flex-direction:row;align-items:center;gap:6px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l2,#e3e6ea);padding:8px 10px;overflow-x:auto;overflow-y:hidden;flex:none}.dsar-sideGroup{flex-direction:row;gap:4px;flex:none}.dsar-sideLabel,.dsar-sideEmpty,.dsar-sideHint{display:none}.dsar-sideRow{flex:none}.dsar-sideItem{white-space:nowrap;padding:5px 8px;gap:6px}.dsar-sideFoot{margin-top:0;padding-top:0;flex-direction:row;flex:none}.dsar-sideAdd{width:auto}}',
        '@media (prefers-reduced-motion:reduce){.dsar-drawer{animation:none}.dsar-spinner{animation:none}}',
      ].join('');

      /* ------------------------------------------------------------ small UI */
      function Spinner() { return h('span', { className: 'dsar-spinner', 'aria-hidden': 'true' }); }

      function EmptyState(props) {
        return h('div', { className: 'dsar-empty' },
          h('div', { className: 'dsar-emptyIcon' }, h(ArchiveIcon, { size: 30 })),
          h('div', { className: 'dsar-emptyTitle' }, props.title),
          props.text ? h('div', { className: 'dsar-emptyText' }, props.text) : null
        );
      }

      function ModalFrame(props) {
        const onKey = useCallback(function (event) { if (event.key === 'Escape' && !props.busy) props.onClose(); }, [props.busy, props.onClose]);
        useEffect(function () {
          if (typeof window === 'undefined') return undefined;
          window.addEventListener('keydown', onKey);
          return function () { window.removeEventListener('keydown', onKey); };
        }, [onKey]);
        return h('div', { className: 'dsar-overlay', role: 'presentation', onMouseDown: function (event) { if (event.target === event.currentTarget && !props.busy) props.onClose(); } },
          h('div', { className: 'dsar-modal' + (props.wide ? ' dsar-modalWide' : '') + (props.className ? ' ' + props.className : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': props.title, onClick: function (event) { event.stopPropagation(); } }, props.children)
        );
      }

      /* --------------------------------------------------------- preview drawer */
      function PreviewDrawer(props) {
        const preview = props.preview;
        const [state, setState] = useState({ loading: true, error: '', data: null });
        const [reloadKey, setReloadKey] = useState(0);
        const onClose = props.onClose;
        useEffect(function () {
          let cancelled = false;
          setState({ loading: true, error: '', data: null });
          apiRequest('/preview', { method: 'POST', body: { sessionId: preview.sessionId } })
            .then(function (data) { if (!cancelled) setState({ loading: false, error: '', data: data }); })
            .catch(function (error) { if (!cancelled) setState({ loading: false, error: error && error.message ? error.message : String(error), data: null }); });
          return function () { cancelled = true; };
        }, [preview.sessionId, reloadKey]);
        const onKey = useCallback(function (event) { if (event.key === 'Escape') onClose(); }, [onClose]);
        useEffect(function () {
          if (typeof window === 'undefined') return undefined;
          window.addEventListener('keydown', onKey);
          return function () { window.removeEventListener('keydown', onKey); };
        }, [onKey]);
        const data = state.data;
        const messages = data && Array.isArray(data.messages) ? data.messages : [];
        const title = preview.title || (data && data.title) || T('common.untitled');
        return h('div', { className: 'dsar-overlay dsar-drawerOverlay', role: 'presentation', onMouseDown: function (event) { if (event.target === event.currentTarget) onClose(); } },
          h('aside', { className: 'dsar-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('preview.aria', { title: title }), onClick: function (event) { event.stopPropagation(); } },
            h('div', { className: 'dsar-drawerHead' },
              h('div', { className: 'dsar-drawerTitleWrap' },
                h('h2', { className: 'dsar-drawerTitle' }, title),
                h('p', { className: 'dsar-drawerSub' }, data && !state.loading && !state.error
                  ? (T('preview.subtitle', { count: data.totalMessages || messages.length }) + (data.truncated ? T('preview.subtitleTruncated') : ''))
                  : T('preview.subtitleIdle'))
              ),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('preview.closeAria'), onClick: onClose }, '×')
            ),
            h('div', { className: 'dsar-drawerBody' },
              state.loading ? h('div', { className: 'dsar-center' }, h(Spinner), h('div', null, T('preview.loading'))) : null,
              !state.loading && state.error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' },
                h('div', { className: 'dsar-bannerBody' }, T('preview.loadError', { error: state.error })),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', onClick: function () { setReloadKey(function (value) { return value + 1; }); } }, T('preview.retry'))
              ) : null,
              !state.loading && !state.error && data ? h('div', null,
                data.truncated ? h('div', { className: 'dsar-banner dsar-banner-info', style: { marginBottom: '9px' } }, h('div', { className: 'dsar-bannerBody' }, T('preview.truncatedBanner'))) : null,
                messages.length === 0 ? h(EmptyState, { title: T('preview.emptyTitle'), text: T('preview.emptyText') }) : h('div', { className: 'dsar-drawerMessages', style: { display: 'flex', flexDirection: 'column', gap: '9px' } },
                  messages.map(function (message, index) {
                    const isUser = message.role === 'user';
                    return h('div', { key: index, className: 'dsar-msg' + (isUser ? ' dsar-msg-user' : '') },
                      h('div', { className: 'dsar-msgRole' }, isUser ? T('preview.roleUser') : T('preview.roleAssistant')),
                      h('p', { className: 'dsar-msgText' }, message.text || '')
                    );
                  })
                )
              ) : null
            ),
            h('div', { className: 'dsar-drawerFoot' },
              h('button', { type: 'button', className: 'dsar-btn', onClick: onClose }, T('preview.close')),
              h('button', { type: 'button', className: 'dsar-btn', disabled: !!props.busy, onClick: function () { props.onUnarchive({ id: preview.sessionId, title: preview.title }, false); } }, T('preview.restore')),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', disabled: !!props.busy, onClick: function () { props.onUnarchive({ id: preview.sessionId, title: preview.title }, true); } }, T('preview.restoreOpen'))
            )
          )
        );
      }

      /* --------------------------------------------------------- settings modal */
      function SettingsModal(props) {
        const prefs = props.prefs || {};
        const [autoClassify, setAutoClassify] = useState(!!prefs.autoClassify);
        const [classifyMode, setClassifyMode] = useState(prefs.classifyMode === 'title' ? 'title' : 'summary');
        const [summaryBudget, setSummaryBudget] = useState(String(typeof prefs.summaryBudget === 'number' ? prefs.summaryBudget : SUMMARY_BUDGET_DEFAULT));
        const [model, setModel] = useState(prefs.model || '');
        const [language, setLanguage] = useState(prefs.language === 'zh' || prefs.language === 'en' ? prefs.language : 'auto');
        const [saving, setSaving] = useState(false);
        const [error, setError] = useState('');
        const models = props.models || { loading: false, list: [], error: '' };
        const loadModels = props.onLoadModels;
        const onClose = props.onClose;
        useEffect(function () { if (typeof loadModels === 'function') loadModels(); }, [loadModels]);
        const submit = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          if (saving) return;
          const parsedBudget = parseSummaryBudget(summaryBudget)
            ?? (summaryMode ? null : (typeof prefs.summaryBudget === 'number' ? prefs.summaryBudget : SUMMARY_BUDGET_DEFAULT));
          if (parsedBudget === null) {
            setError(T('settings.budgetError', { min: SUMMARY_BUDGET_MIN, max: SUMMARY_BUDGET_MAX }));
            return;
          }
          setError('');
          setSaving(true);
          apiRequest('/settings', { method: 'POST', body: { autoClassify: autoClassify, model: String(model || '').trim(), classifyMode: classifyMode, summaryBudget: parsedBudget, language: language } })
            .then(function (result) { setSaving(false); if (typeof props.onSaved === 'function') props.onSaved(result); })
            .catch(function (err) { setSaving(false); setError(err && err.message ? err.message : String(err)); });
        }, [autoClassify, classifyMode, summaryBudget, model, language, saving, props.onSaved, props.prefs]);
        const modelList = Array.isArray(models.list) ? models.list : [];
        const defaultModel = modelList.find(function (entry) { return entry && entry.isDefault; });
        const summaryMode = classifyMode !== 'title';
        return h(ModalFrame, { title: T('settings.title'), onClose: onClose, busy: saving, className: 'dsar-modalSettings' },
          h('div', { className: 'dsar-modalHead' },
            h('div', null,
              h('h2', { className: 'dsar-modalTitle' }, T('settings.title')),
              h('p', { className: 'dsar-modalSub' }, T('settings.sub'))
            ),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('settings.closeAria'), disabled: saving, onClick: onClose }, '×')
          ),
          h('form', { className: 'dsar-formLayout', onSubmit: submit },
            h('div', { className: 'dsar-formScroll' },
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-language' }, T('settings.languageLabel')),
              h('select', { id: 'dsar-language', className: 'dsar-select', value: language, disabled: saving, style: { maxWidth: '100%' }, onChange: function (event) { const value = event.target.value; setLanguage(value === 'zh' || value === 'en' ? value : 'auto'); } },
                h('option', { value: 'auto' }, T('settings.languageAuto')),
                h('option', { value: 'zh' }, T('settings.languageZh')),
                h('option', { value: 'en' }, T('settings.languageEn'))
              ),
              h('div', { className: 'dsar-fieldHint' }, T('settings.languageHint'))
            ),
            h('div', { className: 'dsar-divider' }),
            h('div', { className: 'dsar-switchRow' },
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'dsar-fieldLabel' }, T('settings.autoLabel')),
                h('div', { className: 'dsar-fieldHint' }, T('settings.autoHint'))
              ),
              h('button', { type: 'button', className: 'dsar-switch', role: 'switch', 'aria-checked': autoClassify ? 'true' : 'false', 'aria-label': T('settings.autoLabel'), disabled: saving, onClick: function () { setAutoClassify(function (value) { return !value; }); } })
            ),
            h('div', { className: 'dsar-divider' }),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-classify-mode' }, T('settings.modeLabel')),
              h('select', { id: 'dsar-classify-mode', className: 'dsar-select', value: classifyMode, disabled: saving, style: { maxWidth: '100%' }, onChange: function (event) { setClassifyMode(event.target.value === 'title' ? 'title' : 'summary'); } },
                h('option', { value: 'summary' }, T('settings.modeSummary')),
                h('option', { value: 'title' }, T('settings.modeTitle'))
              ),
              h('div', { className: 'dsar-fieldHint' }, summaryMode ? T('settings.modeSummaryHint') : T('settings.modeTitleHint'))
            ),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-summary-budget' }, T('settings.budgetLabel')),
              h('input', { id: 'dsar-summary-budget', className: 'dsar-input', type: 'number', min: SUMMARY_BUDGET_MIN, max: SUMMARY_BUDGET_MAX, step: 100, value: summaryBudget, disabled: saving || !summaryMode, onChange: function (event) { setSummaryBudget(event.target.value); }, autoComplete: 'off', style: { maxWidth: '180px' } }),
              h('div', { className: 'dsar-fieldHint' }, T('settings.budgetHint'))
            ),
            h('div', { className: 'dsar-divider' }),
            h('div', { className: 'dsar-field' },
              h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-model-input' }, T('settings.modelLabel')),
              h('input', { id: 'dsar-model-input', className: 'dsar-input', type: 'text', list: 'dsar-model-options', value: model, maxLength: 200, placeholder: T('settings.modelPlaceholder'), onChange: function (event) { setModel(event.target.value); }, disabled: saving, autoComplete: 'off', spellCheck: false, 'aria-label': T('settings.modelAria') }),
              h('datalist', { id: 'dsar-model-options' }, modelList.map(function (entry) { return h('option', { key: entry.id, value: entry.id }, (entry.label ? entry.label + ' · ' : '') + (entry.isDefault ? T('settings.hostDefault') : entry.provider)); })),
              h('div', { className: 'dsar-fieldHint' }, T('settings.modelHint')),
              models.loading ? h('div', { className: 'dsar-fieldHint' }, T('settings.modelsLoading')) : null,
              models.error ? h('div', { className: 'dsar-fieldHint' }, T('settings.modelsError', { error: models.error })) : null,
              !models.loading && !models.error && modelList.length > 0 ? h('div', null,
                h('div', { className: 'dsar-fieldHint', style: { marginTop: '4px' } }, defaultModel
                  ? T('settings.defaultModel', { model: defaultModel.id })
                  : T('settings.availableModels', { detail: T('settings.modelCount', { count: modelList.length }) })),
                h('div', { className: 'dsar-modelChips', style: { marginTop: '5px' } }, modelList.slice(0, 10).map(function (entry) {
                  return h('button', { key: entry.id, type: 'button', className: 'dsar-modelChip', title: entry.id, disabled: saving, onClick: function () { setModel(entry.id); } }, entry.id + (entry.isDefault ? T('settings.modelChipDefault') : ''));
                }))
              ) : null
            ),
            h('div', { className: 'dsar-privacy' },
              h('strong', null, T('settings.privacyStrong')), summaryMode ? T('settings.privacySummary') : T('settings.privacyTitle'),
              T('settings.privacyTail')
            ),
            ),
            h('div', { className: 'dsar-formBottom' },
              error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, T('settings.saveFailed', { error: error }))) : null,
              h('div', { className: 'dsar-modalFoot' },
                h('button', { type: 'button', className: 'dsar-btn', disabled: saving, onClick: onClose }, T('settings.cancel')),
                h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: saving }, saving ? T('settings.saving') : T('settings.save'))
              )
            )
          )
        );
      }

      /* -------------------------------------------------------- category modal */
      function CategoryModal(props) {
        const modal = props.modal;
        const categories = props.categories || [];
        const creating = modal.mode === 'create';
        const initialCategory = !creating ? (categories.find(function (item) { return item.id === modal.targetId; }) || categories[0] || null) : null;
        const [selectedId, setSelectedId] = useState(initialCategory ? initialCategory.id : '');
        const [name, setName] = useState(creating ? '' : (initialCategory ? initialCategory.name : ''));
        const [description, setDescription] = useState(creating ? '' : (initialCategory ? initialCategory.description : ''));
        const [mergeTarget, setMergeTarget] = useState('');
        const [confirmDelete, setConfirmDelete] = useState(false);
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState('');
        const selected = !creating ? (categories.find(function (item) { return item.id === selectedId; }) || null) : null;
        const selectedName = selected ? selected.name : '';
        const selectedDescription = selected ? selected.description : '';
        const selectedExists = !!selected;
        const mergeOptions = selected ? categories.filter(function (item) { return item.id !== selected.id; }) : [];
        // 只在选中的分区或其服务端内容真的变化时同步表单；轮询刷新拿到同名同描述的新对象时，
        // 不能把用户正在编辑的名称/描述冲掉。
        useEffect(function () {
          if (creating) return;
          if (selectedExists) {
            setName(selectedName);
            setDescription(selectedDescription);
            setMergeTarget(function (value) { return value === selectedId ? '' : value; });
          } else {
            setName('');
            setDescription('');
            setMergeTarget('');
          }
        }, [creating, selectedId, selectedName, selectedDescription, selectedExists]);
        const onClose = props.onClose;
        const callAction = useCallback(function (fn, message, closeAfter, onDone) {
          if (busy) return;
          setError('');
          setBusy(true);
          fn().then(function () {
            setBusy(false);
            if (typeof onDone === 'function') onDone();
            if (typeof props.onChanged === 'function') props.onChanged(message, !!closeAfter);
          }).catch(function (err) {
            setBusy(false);
            setError(err && err.message ? err.message : String(err));
          });
        }, [busy, props.onChanged]);
        const submitCreate = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          const trimmedName = String(name || '').trim();
          const trimmedDescription = String(description || '').trim();
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'create', name: trimmedName, description: trimmedDescription } }); }, T('cat.created', { name: trimmedName }), true);
        }, [name, description, callAction]);
        const submitUpdate = useCallback(function (event) {
          if (event && event.preventDefault) event.preventDefault();
          if (!selected) return;
          const trimmedName = String(name || '').trim();
          const trimmedDescription = String(description || '').trim();
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'update', categoryId: selected.id, name: trimmedName, description: trimmedDescription } }); }, T('cat.updated', { name: trimmedName }), false);
        }, [name, description, selected, callAction]);
        const chooseCategory = useCallback(function (id) {
          const found = categories.find(function (item) { return item.id === id; }) || null;
          setSelectedId(id);
          setName(found ? found.name : '');
          setDescription(found ? found.description : '');
          setMergeTarget('');
          setConfirmDelete(false);
          setError('');
        }, [categories]);
        const submitMerge = useCallback(function () {
          if (!selected || !mergeTarget) return;
          const target = categories.find(function (item) { return item.id === mergeTarget; }) || null;
          if (!target) return;
          const sourceName = selected.name;
          const targetId = target.id;
          const targetName = target.name;
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'merge', fromCategoryId: selected.id, targetCategoryId: targetId } }); }, T('cat.merged', { source: sourceName, target: targetName }), false, function () {
            setConfirmDelete(false);
            setSelectedId(targetId);
            setMergeTarget('');
          });
        }, [selected, mergeTarget, categories, callAction]);
        const submitDelete = useCallback(function () {
          if (!selected) return;
          const deletedId = selected.id;
          const deletedName = selected.name;
          const next = categories.find(function (item) { return item.id !== deletedId; }) || null;
          callAction(function () { return apiRequest('/categories', { method: 'POST', body: { op: 'delete', categoryId: deletedId } }); }, T('cat.deleted', { name: deletedName }), false, function () {
            setConfirmDelete(false);
            if (next) { setSelectedId(next.id); setName(next.name); setDescription(next.description); } else { setSelectedId(''); setName(''); setDescription(''); }
          });
        }, [selected, categories, callAction]);
        const busyFlag = busy;
        if (!creating && !selected) {
          return h(ModalFrame, { title: T('cat.manageTitle'), onClose: onClose, busy: busyFlag },
            h('div', { className: 'dsar-modalHead' },
              h('div', null, h('h2', { className: 'dsar-modalTitle' }, T('cat.manageTitle')), h('p', { className: 'dsar-modalSub' }, T('cat.emptySub'))),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('cat.closeManageAria'), onClick: onClose }, '×')
            ),
            h('div', { className: 'dsar-empty' },
              h('div', { className: 'dsar-emptyTitle' }, T('cat.noCategories')),
              h('div', { className: 'dsar-emptyText' }, T('cat.noCategoriesText')),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', onClick: function () { if (typeof props.onCreateMode === 'function') props.onCreateMode(); } }, T('cat.new'))
            )
          );
        }
        if (creating) {
          return h(ModalFrame, { title: T('cat.newTitle'), onClose: onClose, busy: busyFlag },
            h('div', { className: 'dsar-modalHead' },
              h('div', null, h('h2', { className: 'dsar-modalTitle' }, T('cat.newTitle')), h('p', { className: 'dsar-modalSub' }, T('cat.newSub'))),
              h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('cat.closeNewAria'), disabled: busyFlag, onClick: onClose }, '×')
            ),
            h('form', { className: 'dsar-formStack', onSubmit: submitCreate },
              h('div', { className: 'dsar-field' },
                h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-cat-name' }, T('cat.nameLabel')),
                h('input', { id: 'dsar-cat-name', className: 'dsar-input', type: 'text', value: name, maxLength: 48, placeholder: T('cat.namePlaceholder'), onChange: function (event) { setName(event.target.value); }, disabled: busyFlag, autoComplete: 'off' }),
                h('div', { className: 'dsar-fieldHint' }, T('cat.nameHint'))
              ),
              h('div', { className: 'dsar-field' },
                h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-cat-desc' }, T('cat.descLabel')),
                h('textarea', { id: 'dsar-cat-desc', className: 'dsar-textarea', value: description, maxLength: 240, placeholder: T('cat.descPlaceholder'), onChange: function (event) { setDescription(event.target.value); }, disabled: busyFlag }),
                h('div', { className: 'dsar-fieldHint' }, T('cat.descHint'))
              ),
              error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, error)) : null,
              h('div', { className: 'dsar-modalFoot' },
                h('button', { type: 'button', className: 'dsar-btn', disabled: busyFlag, onClick: onClose }, T('cat.cancel')),
                h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: busyFlag }, busyFlag ? T('settings.saving') : T('cat.createSubmit'))
              )
            )
          );
        }
        const editedName = String(name || '').trim();
        const editedDescription = String(description || '').trim();
        const targetCategory = mergeTarget ? categories.find(function (item) { return item.id === mergeTarget; }) || null : null;
        return h(ModalFrame, { title: T('cat.manageTitle'), onClose: onClose, busy: busyFlag, wide: true },
          h('div', { className: 'dsar-modalHead' },
            h('div', null, h('h2', { className: 'dsar-modalTitle' }, T('cat.manageTitle')), h('p', { className: 'dsar-modalSub' }, T('cat.manageSub'))),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('cat.closeManageAria'), disabled: busyFlag, onClick: onClose }, '×')
          ),
          error ? h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, error)) : null,
          h('div', { className: 'dsar-manageGrid' },
            h('div', { className: 'dsar-catPicker', role: 'tablist', 'aria-label': T('cat.pickAria') },
              categories.map(function (category) {
                const active = selected && category.id === selected.id;
                return h('button', { key: category.id, type: 'button', role: 'tab', 'aria-selected': active ? 'true' : 'false', className: 'dsar-catPick' + (active ? ' dsar-catPickActive' : ''), onClick: function () { if (!busyFlag) chooseCategory(category.id); } },
                  h('span', { className: 'dsar-catPickName' }, category.name),
                  h('span', { className: 'dsar-countPill' }, String(category.count || 0))
                );
              })
            ),
            h('div', { className: 'dsar-managePane' },
              h('form', { className: 'dsar-formStack', onSubmit: submitUpdate },
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-edit-name' }, T('cat.nameLabel')),
                  h('input', { id: 'dsar-edit-name', className: 'dsar-input', type: 'text', value: name, maxLength: 48, onChange: function (event) { setName(event.target.value); }, disabled: busyFlag, autoComplete: 'off' }),
                  h('div', { className: 'dsar-fieldHint' }, T('cat.nameHintEdit'))
                ),
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-edit-desc' }, T('cat.descLabel')),
                  h('textarea', { id: 'dsar-edit-desc', className: 'dsar-textarea', value: description, maxLength: 240, onChange: function (event) { setDescription(event.target.value); }, disabled: busyFlag }),
                  h('div', { className: 'dsar-fieldHint' }, T('cat.descHintEdit', { count: selected ? (selected.count || 0) : 0 }))
                ),
                h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
                  h('button', { type: 'submit', className: 'dsar-btn dsar-btnPrimary', disabled: busyFlag || editedName.length < 2 || editedDescription.length < 1 }, busyFlag ? T('settings.saving') : T('cat.save'))
                )
              ),
              h('div', { className: 'dsar-divider' }),
              h('div', { className: 'dsar-field' },
                h('div', { className: 'dsar-fieldLabel' }, T('cat.mergeLabel')),
                h('div', { className: 'dsar-fieldHint' }, T('cat.mergeHint', { name: selected ? selected.name : '' })),
                mergeOptions.length === 0 ? h('div', { className: 'dsar-fieldHint' }, T('cat.noMergeTargets')) : h('div', { className: 'dsar-hintRow' },
                  h('select', { className: 'dsar-select', value: mergeTarget, 'aria-label': T('cat.mergeSelectAria'), disabled: busyFlag, onChange: function (event) { setMergeTarget(event.target.value); } },
                    h('option', { value: '' }, T('cat.mergePlaceholder')),
                    mergeOptions.map(function (option) { return h('option', { key: option.id, value: option.id }, option.name); })
                  ),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busyFlag || !targetCategory, onClick: submitMerge }, T('cat.mergeBtn'))
                )
              ),
              h('div', { className: 'dsar-dangerZone' },
                h('div', { className: 'dsar-dangerTitle' }, T('cat.deleteTitle')),
                h('div', { className: 'dsar-dangerText' }, T('cat.deleteText')),
                !confirmDelete ? h('div', { style: { display: 'flex', justifyContent: 'flex-start' } },
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busyFlag, onClick: function () { setConfirmDelete(true); } }, T('cat.deleteBtn'))
                ) : h('div', { className: 'dsar-hintRow' },
                  h('span', { className: 'dsar-dangerText' }, T('cat.deleteConfirm', { name: selected ? selected.name : '', count: selected ? (selected.count || 0) : 0 })),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busyFlag, onClick: submitDelete }, busyFlag ? T('cat.working') : T('cat.confirmDelete')),
                  h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busyFlag, onClick: function () { setConfirmDelete(false); } }, T('cat.cancel'))
                )
              )
            )
          ),
          h('div', { className: 'dsar-modalFoot' },
            h('button', { type: 'button', className: 'dsar-btn', disabled: busyFlag, onClick: onClose }, T('cat.close'))
          )
        );
      }

      /* ------------------------------------------------------------ hint card */
      function HintCard(props) {
        const item = props.item;
        const hint = item.hint || {};
        const categories = props.categories || [];
        const busy = !!props.busy;
        const isNew = hint.kind === 'new';
        const targetExists = hint.categoryId && categories.some(function (category) { return category.id === hint.categoryId; });
        const [selectedCategory, setSelectedCategory] = useState(isNew ? '' : (targetExists ? hint.categoryId : ''));
        const [name, setName] = useState(isNew && hint.newCategory ? (hint.newCategory.name || '') : '');
        const [description, setDescription] = useState(isNew && hint.newCategory ? (hint.newCategory.description || '') : '');
        const [existingCategory, setExistingCategory] = useState('');
        const badge = statusInfo(item);
        const confidence = confidenceText(hint.confidence);
        const reasonLine = hint.reason || (item.reason || '');
        const editedName = String(name || '').trim();
        const editedDescription = String(description || '').trim();
        const sameNameCategory = isNew ? findSameNameCategory(categories, editedName) : null;
        const canAcceptNew = !busy && (!!sameNameCategory || (editedName.length >= 2 && editedDescription.length >= 1));
        return h('article', { className: 'dsar-card dsar-card-hint' },
          h('div', { className: 'dsar-cardHead' },
            h('div', { className: 'dsar-cardTitleWrap' },
              h('button', { type: 'button', className: 'dsar-cardTitleBtn', title: T('hint.previewTitle'), onClick: function () { props.onPreview(item); } }, item.title || T('common.untitled')),
              h('div', { className: 'dsar-cardMeta', style: { marginTop: '3px' } },
                h('span', { className: 'dsar-metaPart' }, T('hint.workspace', { name: item.workspace || T('common.ungrouped') })),
                h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'dsar-metaPart' }, T('hint.recentActivity', { time: formatRelativeTime(item.lastActivityAt) })),
                hint.model ? h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·') : null,
                hint.model ? h('span', { className: 'dsar-metaPart' }, T('hint.model', { model: hint.model })) : null
              )
            ),
            h('span', { className: 'dsar-badge dsar-badge-' + badge.tone }, badge.text)
          ),
          reasonLine ? h('div', { className: 'dsar-reason' },
            h('div', { className: 'dsar-reasonLine' },
              h('span', { className: 'dsar-reasonLabel' }, T('hint.reasonLabel')),
              h('span', { className: 'dsar-reasonText' }, reasonLine)
            ),
            h('div', { className: 'dsar-reasonFoot' }, T('hint.confidenceFoot', { confidence: confidence || T('hint.confidenceUnknown') }))
          ) : h('div', { className: 'dsar-reasonFoot' }, T('hint.needsConfirm')),
          h('div', { className: 'dsar-hintBox' },
            isNew ? h('div', { className: 'dsar-formStack' },
              h('div', { className: 'dsar-hintLead' }, sameNameCategory
                ? T('hint.sameName', { name: sameNameCategory.name })
                : T('hint.newLead')),
              h('div', { className: 'dsar-hintEditGrid' },
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-hint-name-' + item.id }, T('hint.newNameLabel')),
                  h('input', { id: 'dsar-hint-name-' + item.id, className: 'dsar-input', type: 'text', value: name, maxLength: 48, disabled: busy, onChange: function (event) { setName(event.target.value); }, autoComplete: 'off' })
                ),
                h('div', { className: 'dsar-field' },
                  h('label', { className: 'dsar-fieldLabel', htmlFor: 'dsar-hint-desc-' + item.id }, T('hint.newDescLabel')),
                  h('input', { id: 'dsar-hint-desc-' + item.id, className: 'dsar-input', type: 'text', value: description, maxLength: 240, disabled: busy, onChange: function (event) { setDescription(event.target.value); }, autoComplete: 'off' })
                )
              ),
              h('div', { className: 'dsar-fieldHint' }, T('hint.newFieldsHint')),
              h('div', { className: 'dsar-hintRow' },
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: !canAcceptNew, onClick: function () {
                  if (sameNameCategory) props.onAccept(item, { categoryId: sameNameCategory.id });
                  else props.onAccept(item, { name: editedName, description: editedDescription });
                } }, busy ? T('cat.working') : (sameNameCategory ? T('hint.acceptInto', { name: sameNameCategory.name }) : T('hint.acceptNew'))),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busy, onClick: function () { props.onIgnore(item); } }, T('hint.ignore')),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, T('hint.viewPreview'))
              ),
              categories.length > 0 ? h('div', { className: 'dsar-hintRow', style: { borderTop: '1px dashed var(--dsw-alias-border-l2,#d8dde4)', paddingTop: '8px' } },
                h('span', { className: 'dsar-fieldHint', style: { flex: 'none' } }, T('hint.orExisting')),
                h('select', { className: 'dsar-select', value: existingCategory, 'aria-label': T('hint.chooseExistingAria'), disabled: busy, onChange: function (event) { setExistingCategory(event.target.value); } },
                  h('option', { value: '' }, T('hint.chooseExisting')),
                  categories.map(function (category) { return h('option', { key: category.id, value: category.id }, category.name); })
                ),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy || !existingCategory, onClick: function () { if (existingCategory) props.onAccept(item, { categoryId: existingCategory }); } }, T('hint.moveToChosen'))
              ) : null
            ) : h('div', { className: 'dsar-formStack' },
              h('div', { className: 'dsar-hintLead' }, T('hint.suggestedLead'), h('strong', null, targetExists ? (function () { const found = categories.find(function (category) { return category.id === hint.categoryId; }); return found ? found.name : T('hint.categoryMissing'); })() : T('hint.originalMissing'))),
              h('div', { className: 'dsar-hintRow' },
                h('label', { className: 'dsar-fieldHint', htmlFor: 'dsar-hint-target-' + item.id, style: { flex: 'none' } }, T('hint.acceptTarget')),
                h('select', { id: 'dsar-hint-target-' + item.id, className: 'dsar-select', value: selectedCategory, disabled: busy || categories.length === 0, onChange: function (event) { setSelectedCategory(event.target.value); } },
                  h('option', { value: '' }, categories.length === 0 ? T('hint.noCategories') : T('hint.chooseTarget')),
                  categories.map(function (category) { return h('option', { key: category.id, value: category.id }, category.name); })
                )
              ),
              h('div', { className: 'dsar-hintRow' },
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: busy || !selectedCategory, onClick: function () { if (selectedCategory) props.onAccept(item, { categoryId: selectedCategory }); } }, busy ? T('cat.working') : (selectedCategory && selectedCategory !== hint.categoryId ? T('hint.acceptMove') : T('hint.accept'))),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnDanger', disabled: busy, onClick: function () { props.onIgnore(item); } }, T('hint.ignore')),
                h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, T('hint.viewPreview'))
              )
            )
          )
        );
      }

      /* ---------------------------------------------------------- session card */
      function SessionCard(props) {
        const item = props.item;
        const categories = props.categories || [];
        const category = props.category || null;
        const busy = !!props.busy;
        const badge = statusInfo(item);
        const status = item.status;
        const statusLabel = item.hold && item.status === 'held' ? (item.hold.reason === 'ignored' ? T('status.ignored') : T('status.categoryDeleted')) : status;
        const displayReason = localizedReasonText;
        const reasonLines = [];
        const reasonFoot = [];
        if (status === 'classified') {
          if (item.reason) reasonLines.push({ label: T('session.reasonLabel'), text: displayReason(item.reason) });
          const confidence = confidenceText(item.confidence);
          reasonFoot.push(item.origin === 'user' ? T('session.sourceUser') : (confidence ? T('session.sourceAiConfidence', { confidence: confidence }) : T('session.sourceAi')));
          if (item.model) reasonFoot.push(T('session.model', { model: item.model }));
          if (category) reasonFoot.push(T('session.categoryFoot', { name: category.name }));
        } else if (status === 'inbox') {
          if (item.reason) reasonLines.push({ label: T('session.inboxReason'), text: displayReason(item.reason) });
          if (item.model) reasonFoot.push(T('session.model', { model: item.model }));
          reasonFoot.push(T('session.aiUnsure'));
        } else if (status === 'stale') {
          reasonLines.push({ label: T('session.statusLabel'), text: T('session.staleText') });
          if (category) reasonFoot.push(T('session.lastFiled', { name: category.name }));
          if (item.model) reasonFoot.push(T('session.lastModel', { model: item.model }));
        } else if (status === 'held') {
          reasonLines.push({ label: T('session.statusLabel'), text: item.hold && item.hold.reason === 'ignored' ? T('session.heldIgnored') : T('session.heldDeleted') });
          reasonFoot.push(T('session.retryHint'));
        } else if (status === 'failed') {
          const failure = item.failure || {};
          const attempts = typeof failure.attempts === 'number' ? failure.attempts : 1;
          const nextRetry = failure.nextRetryAt || 0;
          let retryText = '';
          if (nextRetry > 0 && attempts < MAX_AUTO_ATTEMPTS) {
            const serverNow = typeof props.serverNow === 'number' ? props.serverNow : Date.now();
            const wait = nextRetry - serverNow;
            retryText = wait > 0 ? T('session.retryIn', { wait: formatWait(wait) }) : T('session.retrySoon');
          } else { retryText = T('session.retryStopped'); }
          reasonLines.push({ label: T('session.failedReason'), text: T('session.attempts', { error: failure.lastError || T('status.failed'), count: attempts }) });
          reasonFoot.push(retryText);
        } else if (status === 'queued') {
          reasonLines.push({ label: T('session.statusLabel'), text: T('session.queuedText') });
        } else if (status === 'classifying') {
          reasonLines.push({ label: T('session.statusLabel'), text: T('session.classifyingText') });
        } else if (status === 'unclassified') {
          reasonLines.push({ label: T('session.statusLabel'), text: props.autoClassify ? T('session.unclassifiedAuto') : T('session.unclassifiedManual') });
        }
        const queuedOrClassifying = status === 'queued' || status === 'classifying';
        const requeueLabel = queuedOrClassifying ? (status === 'queued' ? T('session.queuedBtn') : T('session.classifyingBtn')) : ((status === 'unclassified' || status === 'inbox') ? T('session.sendClassifier') : T('session.reclassify'));
        const requeueTitle = status === 'unclassified' || status === 'inbox' ? T('session.sendTitle') : T('session.reclassifyTitle');
        return h('article', { className: 'dsar-card' },
          h('div', { className: 'dsar-cardHead' },
            h('div', { className: 'dsar-cardTitleWrap' },
              h('button', { type: 'button', className: 'dsar-cardTitleBtn', title: T('hint.previewTitle'), onClick: function () { props.onPreview(item); } }, item.title || T('common.untitled')),
              h('div', { className: 'dsar-cardMeta', style: { marginTop: '3px' } },
                h('span', { className: 'dsar-metaPart' }, T('hint.workspace', { name: item.workspace || T('common.ungrouped') })),
                h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'dsar-metaPart' }, T('hint.recentActivity', { time: formatRelativeTime(item.lastActivityAt, props.now) })),
                status === 'classified' && category ? h('span', { className: 'dsar-metaDot', 'aria-hidden': 'true' }, '·') : null,
                status === 'classified' && category ? h('span', { className: 'dsar-metaPart dsar-metaStrong' }, T('session.categoryFoot', { name: category.name })) : null
              )
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flex: 'none' } },
              status === 'classifying' || status === 'queued' ? h(Spinner) : null,
              h('span', { className: 'dsar-badge dsar-badge-' + badge.tone }, badge.text)
            )
          ),
          h('div', { className: 'dsar-reason' },
            reasonLines.map(function (line, index) {
              return h('div', { key: index, className: 'dsar-reasonLine' },
                h('span', { className: 'dsar-reasonLabel' }, line.label),
                h('span', { className: 'dsar-reasonText' }, line.text)
              );
            }),
            reasonFoot.length > 0 ? h('div', { className: 'dsar-reasonFoot' }, reasonFoot.join(' · ')) : null
          ),
          h('div', { className: 'dsar-cardActions' },
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnPrimary', disabled: busy, onClick: function () { props.onUnarchive(item, false); } }, T('session.restore')),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy, onClick: function () { props.onUnarchive(item, true); } }, T('session.restoreOpen')),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: busy || queuedOrClassifying, title: requeueTitle, onClick: function () { props.onRequeue(item); } }, requeueLabel),
            h('label', { className: 'dsar-moveWrap', style: { display: 'inline-flex', minWidth: 0 } },
              h('span', { className: 'dsar-srOnly' }, T('session.moveTo')),
              h('select', { className: 'dsar-select', value: status === 'classified' && category ? item.categoryId : '', disabled: busy || categories.length === 0, 'aria-label': T('session.moveAria', { title: item.title || T('common.untitled') }), onChange: function (event) { const value = event.target.value; if (value) props.onAssign(item, value); } },
                h('option', { value: '' }, categories.length === 0 ? T('session.noCategories') : T('session.movePlaceholder')),
                categories.map(function (entry) { return h('option', { key: entry.id, value: entry.id }, entry.name); })
              )
            ),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost', disabled: busy, onClick: function () { props.onPreview(item); } }, T('session.viewPreview'))
          )
        );
      }

      /* --------------------------------------------------------------- page */
      function ArchiveRoomPage(props) {
        const ctx = props.ctx;
        const [snapshot, setSnapshot] = useState(null);
        const [loading, setLoading] = useState(true);
        const [error, setError] = useState('');
        const [view, setView] = useState('all');
        const [query, setQuery] = useState('');
        const [busy, setBusy] = useState({});
        const [toast, setToast] = useState(null);
        const [preview, setPreview] = useState(null);
        const [settingsOpen, setSettingsOpen] = useState(false);
        const [models, setModels] = useState({ loading: false, list: [], error: '' });
        const [categoryModal, setCategoryModal] = useState(null);
        const [dragState, setDragState] = useState(null);
        const [dropState, setDropState] = useState(null);
        const dragIdRef = useRef(null);
        const seqRef = useRef(0);
        const snapshotRef = useRef(null);
        const busyRef = useRef({});
        const [, setLocaleRevision] = useState(0);

        useEffect(function () {
          currentDisplayLocale();
          if (!localeRuntime || typeof localeRuntime.subscribe !== 'function') return undefined;
          const unsubscribe = localeRuntime.subscribe(function () {
            activeLocale = effectiveDisplayLocale(readRuntimeLocale());
            setLocaleRevision(function (value) { return value + 1; });
          });
          return function () { if (typeof unsubscribe === 'function') unsubscribe(); };
        }, []);

        const refresh = useCallback(function (options) {
          const opts = options || {};
          const seq = seqRef.current + 1;
          seqRef.current = seq;
          if (!opts.silent) setLoading(true);
          return apiRequest('/state').then(function (data) {
            if (seq !== seqRef.current) return;
            snapshotRef.current = data;
            applyLanguagePreference(data && data.preferences ? data.preferences.language : 'auto');
            setSnapshot(data);
            setError('');
            setLoading(false);
          }).catch(function (err) {
            if (seq !== seqRef.current) return;
            setError(err && err.message ? err.message : String(err));
            setLoading(false);
          });
        }, []);

        useEffect(function () { refresh(); }, [refresh]);

        const showToast = useCallback(function (tone, text) {
          setToast({ tone: tone, text: text, id: Date.now() + Math.random() });
        }, []);

        useEffect(function () {
          if (!toast) return undefined;
          const timer = setTimeout(function () { setToast(null); }, toast.tone === 'err' ? 7000 : 4200);
          return function () { clearTimeout(timer); };
        }, [toast]);

        const queueActive = !!(snapshot && ((snapshot.queue && (snapshot.queue.pending > 0 || snapshot.queue.active > 0)) || (snapshot.sessions || []).some(function (item) { return item.status === 'queued' || item.status === 'classifying'; })));
        useEffect(function () {
          const interval = queueActive ? 1100 : 8000;
          const timer = setInterval(function () {
            if (typeof document !== 'undefined' && document.hidden) return;
            refresh({ silent: true });
          }, interval);
          return function () { clearInterval(timer); };
        }, [queueActive, refresh]);

        useEffect(function () {
          const workspaces = getService(ctx, 'workspaces');
          const list = workspaces && workspaces.list;
          if (!list || typeof list.subscribe !== 'function') return undefined;
          let timer = null;
          const onChange = function () {
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () { timer = null; refresh({ silent: true }); }, 450);
          };
          let unsubscribe = null;
          try { unsubscribe = list.subscribe(onChange); } catch (err) { return undefined; }
          return function () {
            if (timer) clearTimeout(timer);
            if (typeof unsubscribe === 'function') unsubscribe();
            else if (unsubscribe && typeof unsubscribe.unsubscribe === 'function') unsubscribe.unsubscribe();
          };
        }, [ctx, refresh]);

        useEffect(function () {
          if (!snapshot) return;
          if (view.indexOf('category:') === 0) {
            const id = view.slice('category:'.length);
            if (!(snapshot.categories || []).some(function (category) { return category.id === id; })) setView('all');
          }
        }, [snapshot, view]);

        const runAction = useCallback(function (key, fn, successText) {
          if (busyRef.current[key]) return Promise.resolve();
          busyRef.current[key] = true;
          setBusy(function (previous) { const next = Object.assign({}, previous); next[key] = true; return next; });
          return Promise.resolve().then(fn).then(function (result) {
            return refresh({ silent: true }).then(function () {
              if (successText) showToast('ok', typeof successText === 'function' ? successText(result) : successText);
            });
          }).catch(function (err) {
            showToast('err', err && err.message ? err.message : String(err));
            return refresh({ silent: true });
          }).then(function () {
            delete busyRef.current[key];
            setBusy(function (previous) { const next = Object.assign({}, previous); delete next[key]; return next; });
          });
        }, [refresh, showToast]);

        const loadModels = useCallback(function () {
          setModels(function (previous) { return { loading: true, list: previous.list || [], error: '' }; });
          return apiRequest('/models').then(function (data) {
            setModels({ loading: false, list: data && Array.isArray(data.models) ? data.models : [], error: '' });
          }).catch(function (err) {
            setModels({ loading: false, list: [], error: err && err.message ? err.message : String(err) });
          });
        }, []);

        const openPreview = useCallback(function (item) { setPreview({ sessionId: item.id, title: item.title || T('common.untitled') }); }, []);
        const closePreview = useCallback(function () { setPreview(null); }, []);

        const handleUnarchive = useCallback(function (item, openSession) {
          return runAction('item:' + item.id, function () {
            return apiRequest('/sessions/unarchive', { method: 'POST', body: { sessionId: item.id } }).then(function () {
              setPreview(function (current) { return current && current.sessionId === item.id ? null : current; });
              if (!openSession) { showToast('ok', T('toast.restored')); return null; }
              const uiWorkspace = getService(ctx, 'uiWorkspace');
              if (!uiWorkspace || typeof uiWorkspace.openSession !== 'function') {
                showToast('err', T('toast.restoreNoUi'));
                return null;
              }
              return Promise.resolve().then(function () { return uiWorkspace.openSession(item.id); }).then(function () {
                try { const layout = getService(ctx, 'layout'); if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null); } catch (err) { /* 打开面板失败不影响已恢复 */ }
                showToast('ok', T('toast.restoredOpened'));
              }).catch(function (err) {
                showToast('err', T('toast.restoreOpenFailed', { error: err && err.message ? err.message : String(err) }));
              });
            });
          }, null);
        }, [ctx, runAction, showToast]);

        const handleRequeue = useCallback(function (item) {
          return runAction('item:' + item.id, function () { return apiRequest('/sessions/requeue', { method: 'POST', body: { sessionId: item.id } }); }, T('toast.requeued'));
        }, [runAction]);

        const handleAssign = useCallback(function (item, categoryId) {
          const category = snapshot && (snapshot.categories || []).find(function (entry) { return entry.id === categoryId; });
          return runAction('item:' + item.id, function () { return apiRequest('/sessions/assign', { method: 'POST', body: { sessionId: item.id, categoryId: categoryId } }); }, T('toast.assigned', { name: category ? category.name : T('toast.assignedChosen') }));
        }, [runAction, snapshot]);

        const handleAcceptHint = useCallback(function (item, payload) {
          const body = Object.assign({ sessionId: item.id }, payload || {});
          const message = function (result) {
            if (result && result.created === true) return T('toast.acceptedNew', { name: result.categoryName || '' });
            if (result && result.categoryName) return T('toast.acceptedInto', { name: result.categoryName });
            return T('toast.acceptedDone');
          };
          return runAction('hint:' + item.id, function () { return apiRequest('/hints/accept', { method: 'POST', body: body }); }, message);
        }, [runAction]);

        const handleIgnoreHint = useCallback(function (item) {
          return runAction('hint:' + item.id, function () { return apiRequest('/hints/ignore', { method: 'POST', body: { sessionId: item.id } }); }, T('toast.ignored'));
        }, [runAction]);

        const handleRequeueInbox = useCallback(function () {
          return runAction('inbox', function () { return apiRequest('/sessions/requeue', { method: 'POST', body: { scope: 'inbox' } }); }, function (result) {
            const count = result && typeof result.queued === 'number' ? result.queued : 0;
            return count > 0 ? T('toast.requeuedCount', { count: count }) : T('toast.requeuedNone');
          });
        }, [runAction]);

        const handleToggleAuto = useCallback(function () {
          const current = !!(snapshot && snapshot.preferences && snapshot.preferences.autoClassify);
          return runAction('auto-toggle', function () { return apiRequest('/settings', { method: 'POST', body: { autoClassify: !current } }); }, current ? T('toast.autoPaused') : T('toast.autoEnabled'));
        }, [runAction, snapshot]);

        const openSettings = useCallback(function () { setSettingsOpen(true); loadModels(); }, [loadModels]);
        const openCreateCategory = useCallback(function () { setCategoryModal({ mode: 'create' }); }, []);
        const openManageCategory = useCallback(function (targetId) { setCategoryModal({ mode: 'manage', targetId: targetId || null }); }, []);
        const closeCategoryModal = useCallback(function () { setCategoryModal(null); }, []);
        const handleCategoryChanged = useCallback(function (message, close) {
          showToast('ok', message);
          refresh({ silent: true });
          if (close) setCategoryModal(null);
        }, [refresh, showToast]);
        const handleSettingsSaved = useCallback(function (savedPrefs) {
          if (savedPrefs && typeof savedPrefs === 'object') {
            applyLanguagePreference(savedPrefs.language);
            setLocaleRevision(function (value) { return value + 1; });
          }
          setSettingsOpen(false);
          showToast('ok', T('toast.settingsSaved'));
          refresh({ silent: true });
        }, [refresh, showToast]);
        const handlePreviewUnarchive = useCallback(function (item, open) { return handleUnarchive(item, open); }, [handleUnarchive]);

        const commitCategoryOrder = useCallback(function (nextIds) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories) || !Array.isArray(nextIds)) return;
          const currentIds = current.categories.map(function (category) { return category.id; });
          if (nextIds.length !== currentIds.length) return;
          let changed = false;
          for (let index = 0; index < nextIds.length; index += 1) if (nextIds[index] !== currentIds[index]) { changed = true; break; }
          if (!changed || busyRef.current['category-order']) return;
          const byId = {};
          current.categories.forEach(function (category) { byId[category.id] = category; });
          if (nextIds.some(function (id) { return !byId[id]; })) return;
          const nextSnapshot = Object.assign({}, current, { categories: nextIds.map(function (id) { return byId[id]; }) });
          snapshotRef.current = nextSnapshot;
          setSnapshot(nextSnapshot);
          runAction('category-order', function () {
            return apiRequest('/categories', { method: 'POST', body: { op: 'reorder', categoryIds: nextIds } });
          }, T('toast.orderSaved'));
        }, [runAction]);

        const moveCategory = useCallback(function (sourceId, targetId, after) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories)) return;
          const nextIds = reorderCategoryIds(current.categories.map(function (category) { return category.id; }), sourceId, targetId, after);
          if (nextIds) commitCategoryOrder(nextIds);
        }, [commitCategoryOrder]);

        const moveCategoryByStep = useCallback(function (categoryId, delta) {
          const current = snapshotRef.current;
          if (!current || !Array.isArray(current.categories)) return;
          const nextIds = shiftCategoryId(current.categories.map(function (category) { return category.id; }), categoryId, delta);
          if (nextIds) commitCategoryOrder(nextIds);
        }, [commitCategoryOrder]);

        const categories = snapshot && Array.isArray(snapshot.categories) ? snapshot.categories : [];
        const categoryMap = useMemo(function () { const map = {}; categories.forEach(function (category) { map[category.id] = category; }); return map; }, [categories]);
        const counts = snapshot && snapshot.counts ? snapshot.counts : { archived: 0, categories: 0, classified: 0, hints: 0, inbox: 0 };
        const prefs = snapshot && snapshot.preferences ? snapshot.preferences : { autoClassify: false, model: '', classifyMode: 'summary', summaryBudget: 5000, language: 'auto' };
        const sessions = snapshot && Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
        const list = useMemo(function () { return filterSessions(sessions, { view: view, query: query, categories: categories }); }, [sessions, view, query, categories]);
        const categoryViewId = view.indexOf('category:') === 0 ? view.slice('category:'.length) : '';
        const activeCategory = categoryViewId ? categoryMap[categoryViewId] : null;
        let viewTitle = T('main.allArchived');
        if (view === 'hints') viewTitle = T('main.hintsTitle');
        else if (view === 'inbox') viewTitle = T('main.inboxTitle');
        else if (categoryViewId) viewTitle = activeCategory ? T('main.categoryTitle', { name: activeCategory.name }) : T('main.categoryPlain');
        const diagnostics = snapshot && snapshot.diagnostics ? snapshot.diagnostics : {};
        const health = diagnostics.storeHealth || {};
        const now = Date.now();
        const queuePending = snapshot && snapshot.queue ? (snapshot.queue.pending || 0) : 0;
        const queueActiveNow = snapshot && snapshot.queue ? ((snapshot.queue.pending || 0) + (snapshot.queue.active || 0)) : 0;

        function renderSidebar() {
          const pseudo = [
            { key: 'all', label: T('main.allArchived'), count: counts.archived },
            { key: 'hints', label: T('main.hints'), count: counts.hints },
            { key: 'inbox', label: T('main.inbox'), count: counts.inbox },
          ];
          return h('aside', { className: 'dsar-side', 'aria-label': T('main.navAria') },
            h('div', { className: 'dsar-sideGroup' }, pseudo.map(function (entry) {
              const active = view === entry.key;
              return h('button', { key: entry.key, type: 'button', className: 'dsar-sideItem' + (active ? ' dsar-sideItemActive' : ''), 'aria-current': active ? 'page' : undefined, onClick: function () { setView(entry.key); } },
                h('span', { className: 'dsar-sideItemLabel' }, entry.label),
                h('span', { className: 'dsar-countPill' }, String(entry.count || 0))
              );
            })),
            h('div', { className: 'dsar-sideLabel' }, h('span', null, T('main.categoriesLabel')), h('span', null, String(categories.length) + ' / 40')),
            categories.length > 1 ? h('div', { className: 'dsar-sideHint' }, T('main.dragHint')) : null,
            h('div', { className: 'dsar-sideGroup' },
              categories.length === 0 ? h('div', { className: 'dsar-sideEmpty' }, T('main.noCategories')) : categories.map(function (category) {
                const key = 'category:' + category.id;
                const active = view === key;
                const canReorder = categories.length > 1;
                const dragging = dragState === category.id;
                const dropAfter = dropState && dropState.id === category.id && dragIdRef.current !== category.id ? dropState.after : null;
                const rowClass = 'dsar-sideRow' + (dragging ? ' dsar-sideRowDragging' : '') + (dropAfter === false ? ' dsar-sideRowDropBefore' : (dropAfter === true ? ' dsar-sideRowDropAfter' : ''));
                return h('div', {
                  key: category.id, className: rowClass, draggable: canReorder,
                  onDragStart: function (event) {
                    if (!canReorder) return;
                    dragIdRef.current = category.id;
                    try {
                      if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', category.id); }
                    } catch (error) { /* 某些环境不提供 dataTransfer，仍可通过 ref 完成排序 */ }
                    setDragState(category.id);
                    setDropState(null);
                  },
                  onDragOver: function (event) {
                    const sourceId = dragIdRef.current;
                    if (!sourceId) return;
                    if (sourceId === category.id) { setDropState(function (previous) { return previous ? null : previous; }); return; }
                    event.preventDefault();
                    try { if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'; } catch (error) { /* ignore */ }
                    const rect = event.currentTarget.getBoundingClientRect();
                    const after = event.clientY > rect.top + rect.height / 2;
                    setDropState(function (previous) { return previous && previous.id === category.id && previous.after === after ? previous : { id: category.id, after: after }; });
                  },
                  onDragLeave: function (event) {
                    try { if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return; } catch (error) { /* ignore */ }
                    setDropState(function (previous) { return previous && previous.id === category.id ? null : previous; });
                  },
                  onDrop: function (event) {
                    const sourceId = dragIdRef.current;
                    if (!sourceId) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const after = event.clientY > rect.top + rect.height / 2;
                    dragIdRef.current = null;
                    setDragState(null);
                    setDropState(null);
                    if (sourceId !== category.id) moveCategory(sourceId, category.id, after);
                  },
                  onDragEnd: function () {
                    dragIdRef.current = null;
                    setDragState(null);
                    setDropState(null);
                  },
                },
                  canReorder ? h('span', {
                    className: 'dsar-dragHandle', role: 'button', tabIndex: 0, draggable: true,
                    'aria-label': T('main.dragCategoryAria', { name: category.name }),
                    title: T('main.dragCategoryTitle'),
                    onKeyDown: function (event) {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      event.stopPropagation();
                      moveCategoryByStep(category.id, event.key === 'ArrowUp' ? -1 : 1);
                    },
                  }, '⋮⋮') : null,
                  h('button', { type: 'button', className: 'dsar-sideItem' + (active ? ' dsar-sideItemActive' : ''), 'aria-current': active ? 'page' : undefined, title: category.description, onClick: function () { setView(key); } },
                    h('span', { className: 'dsar-sideItemLabel' }, category.name),
                    h('span', { className: 'dsar-countPill' }, String(category.count || 0))
                  ),
                  h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('main.manageCategoryAria', { name: category.name }), title: T('main.manageCategoryTitle'), onClick: function () { openManageCategory(category.id); } }, '⋯')
                );
              })
            ),
            h('div', { className: 'dsar-sideFoot' },
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-sideAdd', onClick: openCreateCategory }, T('cat.new')),
              categories.length > 0 ? h('button', { type: 'button', className: 'dsar-btn dsar-btnSm dsar-btnGhost dsar-sideAdd', onClick: function () { openManageCategory(activeCategory ? activeCategory.id : categories[0].id); } }, T('main.manageCategories')) : null
            )
          );
        }

        function renderBanners() {
          const banners = [];
          if (error && snapshot) {
            banners.push(h('div', { key: 'err', className: 'dsar-banner dsar-banner-err', role: 'alert' },
              h('div', { className: 'dsar-bannerBody' }, T('main.refreshFailed', { error: error })),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', onClick: function () { refresh(); } }, T('preview.retry'))
            ));
          }
          if (health.readOnly) {
            banners.push(h('div', { key: 'readonly', className: 'dsar-banner dsar-banner-err', role: 'alert' }, h('div', { className: 'dsar-bannerBody' }, T('main.readOnlyBanner', { issue: health.issue || T('main.readOnlyFallback') }))));
          }
          if (diagnostics.serviceIssue) {
            banners.push(h('div', { key: 'service', className: 'dsar-banner dsar-banner-warn', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, T('main.serviceIssue', { issue: diagnostics.serviceIssue }))));
          }
          if (diagnostics.missing > 0) {
            banners.push(h('div', { key: 'missing', className: 'dsar-banner dsar-banner-warn', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, T('main.missingSessions', { count: diagnostics.missing }))));
          }
          if ((diagnostics.skippedSubagent || 0) > 0 || (diagnostics.skippedBlank || 0) > 0) {
            const pieces = [];
            if (diagnostics.skippedSubagent > 0) pieces.push(T('main.skippedSubagent', { count: diagnostics.skippedSubagent }));
            if (diagnostics.skippedBlank > 0) pieces.push(T('main.skippedBlank', { count: diagnostics.skippedBlank }));
            banners.push(h('div', { key: 'skip', className: 'dsar-banner dsar-banner-info', role: 'status' }, h('div', { className: 'dsar-bannerBody' }, T('main.skippedPrefix', { pieces: pieces.join(T('main.listSeparator')) }))));
          }
          if (!prefs.autoClassify) {
            banners.push(h('div', { key: 'paused', className: 'dsar-banner dsar-banner-info', role: 'status' },
              h('div', { className: 'dsar-bannerBody' }, T('main.pausedBanner')),
              h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: !!busy['auto-toggle'], onClick: handleToggleAuto }, T('main.enableAuto'))
            ));
          }
          return banners.length > 0 ? h('div', { className: 'dsar-banners', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, banners) : null;
        }

        function renderList() {
          if (list.length === 0) {
            let title = T('main.emptyNoArchivedTitle');
            let text = T('main.emptyNoArchivedText');
            if (query.trim()) { title = T('main.emptySearchTitle'); text = T('main.emptySearchText', { query: query.trim() }); }
            else if (view === 'hints') { title = T('main.emptyHintsTitle'); text = T('main.emptyHintsText'); }
            else if (view === 'inbox') { title = T('main.emptyInboxTitle'); text = T('main.emptyInboxText'); }
            else if (categoryViewId) { title = T('main.emptyCategoryTitle'); text = T('main.emptyCategoryText'); }
            return h(EmptyState, { title: title, text: text });
          }
          return h('div', { className: 'dsar-list' }, list.map(function (item) {
            if (item.status === 'hint') {
              return h(HintCard, { key: hintKey(item), item: item, categories: categories, busy: !!busy['hint:' + item.id], onAccept: handleAcceptHint, onIgnore: handleIgnoreHint, onPreview: openPreview });
            }
            return h(SessionCard, { key: item.id, item: item, categories: categories, category: item.categoryId ? categoryMap[item.categoryId] || null : null, busy: !!busy['item:' + item.id], autoClassify: !!prefs.autoClassify, serverNow: snapshot.serverNow, now: now, onUnarchive: handleUnarchive, onRequeue: handleRequeue, onAssign: handleAssign, onPreview: openPreview });
          }));
        }

        let content;
        if (!snapshot && loading) {
          content = h('div', { className: 'dsar-center' }, h(Spinner), h('div', null, T('main.loading')));
        } else if (!snapshot && error) {
          content = h('div', { className: 'dsar-center' },
            h('div', { className: 'dsar-banner dsar-banner-err', role: 'alert', style: { maxWidth: '560px', textAlign: 'left' } }, h('div', { className: 'dsar-bannerBody' }, T('main.openFailed', { error: error }))),
            h('button', { type: 'button', className: 'dsar-btn dsar-btnPrimary', onClick: function () { refresh(); } }, T('preview.retry'))
          );
        } else if (snapshot) {
          content = h('div', { className: 'dsar-mainInner' },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '6px 12px' } },
              h('h2', { style: { margin: 0, fontSize: '15px', fontWeight: 650, lineHeight: 1.4 } }, viewTitle),
              h('span', { className: 'dsar-toolCount' }, activeCategory ? activeCategory.description : (view === 'all' ? T('main.allSummary', { archived: counts.archived, classified: counts.classified, hints: counts.hints, inbox: counts.inbox }) : T('main.classifierHint')))
            ),
            renderBanners(),
            h('div', { className: 'dsar-toolbar' },
              h('div', { className: 'dsar-searchWrap' }, h('input', { className: 'dsar-input dsar-searchInput', type: 'search', value: query, placeholder: T('main.searchPlaceholder'), 'aria-label': T('main.searchAria'), onChange: function (event) { setQuery(event.target.value); } })),
              h('span', { className: 'dsar-toolCount' }, query.trim() ? T('main.foundCount', { count: list.length }) : T('main.showingCount', { count: list.length })),
              queueActiveNow > 0 ? h('span', { className: 'dsar-working' }, h(Spinner), snapshot.queue.active ? T('main.workingActive') : T('main.workingQueued', { count: queuePending })) : null,
              (view === 'inbox' || view === 'all') && counts.inbox > 0 ? h('button', { type: 'button', className: 'dsar-btn dsar-btnSm', disabled: !!busy['inbox'], title: T('main.requeueInboxTitle'), onClick: handleRequeueInbox }, busy['inbox'] ? T('main.requeueInboxBusy') : T('main.requeueInbox')) : null
            ),
            renderList()
          );
        }

        return h('div', { className: 'dsar-root' },
          h('header', { className: 'dsar-top' },
            h('div', { className: 'dsar-topInner' },
              h('div', { className: 'dsar-topRow' },
                h('div', { className: 'dsar-heading' },
                  h('div', { className: 'dsar-mark' }, h(ArchiveIcon, { size: 22 })),
                  h('div', { style: { minWidth: 0 } },
                    h('h1', { className: 'dsar-title' }, T('nav.title')),
                    h('p', { className: 'dsar-sub' }, snapshot
                      ? T('main.subSnapshot', { archived: counts.archived, classified: counts.classified, auto: prefs.autoClassify ? T('main.autoOn') : T('main.autoOff') })
                      : T('main.subIntro'))
                  )
                ),
                h('div', { className: 'dsar-topActions' },
                  h('button', { type: 'button', className: 'dsar-btn' + (!prefs.autoClassify ? ' dsar-btnWarnOn' : ''), disabled: !snapshot || !!busy['auto-toggle'], title: T('main.autoToggleTitle'), onClick: handleToggleAuto },
                    h('span', { className: 'dsar-statusDot' + (!prefs.autoClassify ? ' dsar-off' : ''), 'aria-hidden': 'true' }),
                    prefs.autoClassify ? T('main.autoLabelOn') : T('main.autoLabelOff')
                  ),
                  h('button', { type: 'button', className: 'dsar-btn', disabled: loading && !snapshot, title: T('main.refreshTitle'), onClick: function () { refresh({ silent: true }); } }, T('main.refresh')),
                  h('button', { type: 'button', className: 'dsar-btn', disabled: !snapshot, onClick: openSettings }, T('main.settings'))
                )
              )
            )
          ),
          h('div', { className: 'dsar-body' }, renderSidebar(), h('main', { className: 'dsar-main' }, content)),
          preview ? h(PreviewDrawer, { preview: preview, onClose: closePreview, onUnarchive: handlePreviewUnarchive, busy: !!(preview && busy['item:' + preview.sessionId]) }) : null,
          settingsOpen && snapshot ? h(SettingsModal, { prefs: prefs, models: models, onLoadModels: loadModels, onClose: function () { setSettingsOpen(false); }, onSaved: handleSettingsSaved }) : null,
          categoryModal && snapshot ? h(CategoryModal, { key: categoryModal.mode + ':' + (categoryModal.targetId || ''), modal: categoryModal, categories: categories, onClose: closeCategoryModal, onChanged: handleCategoryChanged, onCreateMode: openCreateCategory }) : null,
          toast ? h('div', { className: 'dsar-toast dsar-toast-' + toast.tone, role: toast.tone === 'err' ? 'alert' : 'status', 'aria-live': toast.tone === 'err' ? 'assertive' : 'polite' },
            h('div', { className: 'dsar-toastText' }, toast.text),
            h('button', { type: 'button', className: 'dsar-iconBtn', 'aria-label': T('toast.closed'), onClick: function () { setToast(null); } }, '×')
          ) : null
        );
      }

      /* ------------------------------------------------------------------ apply */
      return {
        name: PACKAGE_ID,
        inject: ['slots', 'locale'],
        apply: function apply(ctx) {
          const localeService = ctx.locale || (typeof ctx.get === 'function' ? ctx.get('locale') : null);
          localeRuntime = localeService || null;
          boundTranslate = null;
          languagePreference = 'auto';
          activeLocale = readRuntimeLocale();
          if (localeService && typeof localeService.register === 'function' && typeof ctx.effect === 'function') {
            ctx.effect(function () { return localeService.register(LOCALE_NS, MESSAGES); }, PACKAGE_ID + ': locale');
          }
          if (localeService && typeof localeService.bind === 'function') {
            try { boundTranslate = localeService.bind(LOCALE_NS); } catch (error) { boundTranslate = null; }
          }
          activeLocale = readRuntimeLocale();
          if (typeof ctx.effect === 'function') {
            ctx.effect(function () {
              if (typeof document === 'undefined' || !document.head) return function () {};
              let tag = document.querySelector('style[data-plugin-css="' + PACKAGE_ID + '/archive-room.css"]');
              const created = !tag;
              if (!tag) {
                tag = document.createElement('style');
                tag.dataset.plugin = PACKAGE_ID;
                tag.dataset.pluginCss = PACKAGE_ID + '/archive-room.css';
                tag.textContent = CSS_TEXT;
                document.head.appendChild(tag);
              }
              return function () { if (created && tag && tag.parentNode) tag.parentNode.removeChild(tag); };
            }, PACKAGE_ID + ': styles');
          }
          const slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : null);
          if (!slots || typeof slots.register !== 'function') return;
          const injector = ctx.slots && typeof ctx.slots.inject === 'function' ? ctx.slots : (typeof slots.inject === 'function' ? slots : null);
          if (!injector) return;
          const Root = function ArchiveRoomRoot() { return h(ArchiveRoomPage, { ctx: ctx }); };
          injector.inject('main', function () { return slots.register({ name: 'main', key: PANEL_ID, locale: LOCALE_NS }, Root); });
          injector.inject('sidebar.panellist', function () { return slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: LOCALE_NS, label: function () { return T('nav.title'); } }, SidebarIcon); });
        },
        __test: { formatRelativeTime: formatRelativeTime, filterSessions: filterSessions, reorderCategoryIds: reorderCategoryIds, shiftCategoryId: shiftCategoryId, statusInfo: statusInfo, confidenceText: confidenceText, formatWait: formatWait, hintKey: hintKey, findSameNameCategory: findSameNameCategory, parseSummaryBudget: parseSummaryBudget, getService: getService, messages: MESSAGES, translate: T, normalizeLocale: normalizeLocaleTag, applyLanguagePreference: applyLanguagePreference, apiRequest: apiRequest, localizedReasonText: localizedReasonText, SettingsModal: SettingsModal },
      };
    },
  });
})();
