# Orbit 界面设计

**中文** · [English](DESIGN.en.md)

**Orbit — Your team’s shared space.**

让每一个小团队，都能拥有专业、可靠且优雅的协作空间。

遵循[产品定位与取舍](PRODUCT.md)。以 2～20 人为常见场景，项目就是共享边界。没有任务时，让人看见可用的文档和资料。需要分工时再突出进度。能用一篇文档和几个引用解决的事，优先让这些入口更好找。

打开项目页，成员先要认出自己正在做的项目。打开用户详情，管理员先要确认在操作谁。改界面前先说清楚用户在这里要做的决定，再看第一眼最醒目的元素能否帮上忙。

## 怎么分组

| 用户要做什么 | 建议的呈现方式 | 容易过头的地方 |
| --- | --- | --- |
| 回到个人空间 | [个人导航](apps/web/src/projects/HomeNav.vue)横向排列。默认打开「我的项目」，切换到待办、对话、项目消息或好友时只展示当前内容 | 默认页混杂多种摘要、邀请表单和重复计数 |
| 选项目继续工作 | [项目卡](apps/web/src/projects/ProjectDirectory.vue)优先保留项目名、身份与进度或资料数，点整张卡片回到上次的位置 | 每张卡都铺开相同的工具栏，挤掉项目名 |
| 获取客户端 | [下载页](apps/web/src/downloads/DownloadPage.vue)突出 Windows 免安装包、校验与下载操作，使用说明按需展开。独立 CLI 两行对齐文件规格、校验与下载入口，登录命令跟随平台切换 | 给每个下载项套同样的大卡，用户需要逐一寻找区别 |
| 跨项目找消息 | [消息中心](apps/web/src/messages/MessageCenter.vue)沿用项目标记和名称。未读数归项目，提及定位到具体消息，阅读位置跟随账号 | 打开面板就全部已读，或把高频消息做成逐条浮动的卡片 |
| 找人或核对权限 | [管理目录](apps/web/src/admin/RecordCards.vue)用头像和姓名帮助辨认，异常状态就近提示。跨人核对同一字段时用对齐的表格 | 给每个数字、角色、日期各套一张卡 |
| 读文档、查活动、看日程 | 让正文连续，事件按时间对齐，用留白区分日期和组别 | 每行都有阴影，时间顺序被边框割断 |

试着去掉一层边框。若视线仍能顺着标题、对齐和间距找到下一步，就保留更轻的版本。卡片的取舍参考 [Notion Gallery](https://www.notion.com/help/galleries) 的字段选择和 [Vercel Project Cards](https://vercel.com/changelog/customizable-widgets-for-project-cards) 的项目摘要。用 [Taste Skill](https://github.com/Leonxlnx/taste-skill) 和 [Anthropic Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) 反查装饰能否换成 Orbit 自己的项目标记、真实进度或有用的留白。

## 个人空间与项目

[个人空间](apps/web/src/projects/Home.vue)帮助成员选择去哪里。[项目内页](apps/web/src/projects/Workspace.vue)让团队在同一个项目里持续工作。切换这两个范围时，导航和内容宽度也随之变化。

- 个人空间用横向导航和居中内容区。默认展示项目，先放这台设备上次打开的项目。一个项目可以独占一行，两个并排，多项目才需要搜索和筛选。没有项目时直接给出「创建」和「加入」。
- [项目标记](apps/web/src/shared/ProjectMark.vue)在个人空间展开成浅色轨道封面，进入项目后缩回到小图标。图形和颜色跟随项目，改名、搜索或重排后仍能认出。悬停时只让图形、箭头和卡片有短促反馈，按下即响应。
- 项目内页保留左侧工具导航、项目切换器与搜索。画布、看板和编辑器利用剩余宽度。点击 Orbit 标志回到个人空间。两个层级的选中提示分别沿横向、纵向移动，快速切换时从当前位置接续。
- 让待办按日期排列，联系人与对话在宽窗口并排，窄窗口一次读一段会话。项目消息独立提供未读和提及筛选，好友申请单独处理。个人顶部按入口显示各自的未读，项目内用消息中心汇总。预览不改变已读位置，隐藏正文的选择在两类会话间共用。
- 日常共用文档的小组可能几周没有任务。给他们看真实的文档和文件数量。首页不请求待办明细或最近资料，也不展开聊天内容。离线或撤权后收起无权内容，保留本机副本和待同步状态的明确提示。

**取舍依据。** [Notion 的侧栏分组](https://www.notion.com/help/navigate-with-the-sidebar)和 [Linear 的个人工作排序](https://linear.app/docs/my-issues)用于区分个人常用内容与全量目录。[飞书消息分组](https://www.feishu.cn/hc/zh-CN/articles/212254138442-消息分组上手指南)和 [Slack 的直接消息与动态](https://slack.com/help/articles/360059928654-How-to-use-Slack--your-quick-start-guide)用于区分联系人、项目会话和提及。保留小团队常用的固定分组，省去配置。采用 [Windows 列表和详情](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/list-details)的可用宽度原则，在并排与单栏之间切换。参考[顶稿侧栏](https://dinggao.design/design/motion-spring-sidebar)和[消息操作栏](https://dinggao.design/design/motion-emoji-quick-bar)，让选中位置和局部操作有反馈，避免重播整个页面。

## 容易失去重心的细节

**项目目录。** 在同一台电脑上比较空账号、一个项目、四个项目和多个长名称。单项目给常用入口更多空间，能容纳两列的四个项目排成两行。用实际卡宽决定图标和名称能否并排。带完整快捷栏的项目把数量并入角色所在行，避免重复操作。

**查找项目。** 仅在存在不同状态时显示状态筛选。项目多或同名时再让搜索常驻。搜索、筛选与页面操作跟随可用宽度换行，避免把首屏留给工具。个人资料页优先展示自己的身份或与对方的共同项目，筛选结果变少时让输入框留在原处。用无任务的小组、同名的课程项目、多人同时提及和特大字号分别检查页面。个人待办与提及从完整的项目集判断重名，筛选后仍保留消歧编号。多个项目并行时把截止时间放在待办标题旁，让任务正文和来源分别占行。

**账号菜单。** 四个短按钮曾在 `max-content` 计算时横向累加，192px 的账号按钮弹出 384px 宽的菜单。[菜单样式](apps/web/src/workspace.css)让每个按钮用 `display: flex` 各占一行，内容宽度取最宽的一项。[账号入口](apps/web/src/projects/Workspace.vue)用 `minWidth: 0` 取消通用的 208px 下限，[浮层定位](apps/web/src/shared/floating.ts)仍考虑按钮实宽和视口。原场景下让菜单与按钮等宽，长文案允许适当变宽。贴边时检查翻转方向和展开原点。

**长项目名。** 拿“华东仓储系统改造计划 · 杭州验收版”和“华东仓储系统改造计划 · 宁波验收版”并排试。[ProjectName](apps/web/src/projects/ProjectName.vue)按可用宽度保留首尾，避免截断组合字符。常规卡片提供全名展开按钮，紧凑入口可在详情中查看全名。同名时再用编号区分。优先让次要信息换行，保住名称、状态和操作入口。

**用户详情。** [详情窗](apps/web/src/admin/OpsDetail.vue)把身份和权限放在前面，关联项目与安全事件分组，窄窗按阅读顺序堆叠。切换记录时保留窗口位置，清掉上一条的确认动作。用页头按钮翻到最后一条时，焦点移到仍可用的按钮。从[关联项目](apps/web/src/admin/UserRelations.vue)返回时恢复筛选、滚动和原入口。按 Esc 只关闭最上层。参考 [Interface Design](https://github.com/Dammyjay93/interface-design) 的操作层次与 [Garden Web Design Engineer](https://github.com/ConardLi/garden-skills/tree/main/skills/web-design-engineer) 的流程审视方法。

## 字、间距和图标

没有照片时用昵称的首个可辨认字符区分成员，按字素切分，保留组合表情。人物头像保持圆形，项目标记使用圆角方形。昵称和头像都可能相同，确认指派或授权仍以用户名和项目为准。

从 [tokens.css](apps/web/src/tokens.css) 选值。默认字号下正文 14px、长文 15px、辅助信息 12–13px、标题 18–21px。用现有 rem 变量跟随[显示设置](apps/web/src/shared/display.ts)。组内可以从 4–8px 试起，组间用 16–24px 拉开距离，再按内容密度调整。参考 [Carbon Spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview)。

浅色和深色都使用 `--ink`、`--sub`、`--surface` 等语义变量。对照 [Keyline](https://keylineicons.com/blog/1000-free-shadcn-ui-icons-in-four-styles) 的轮廓和填充、[D2](https://icons.d2studio.dev/animated) 的局部动效，[产品图标](apps/web/src/shared/productIcons.css)常态以空心线条为主，选中时局部加重。缩到实际尺寸再看图形是否粘连。图标按钮保留可访问名称，侧栏开合无需反复弹出文字提示。

## 动效说明什么变化

- **按下与选中。** [点击反馈](apps/web/src/shared/press.ts)让图形短促回弹，文字和点击区域保持稳定。参考[顶稿侧栏](https://dinggao.design/design/motion-spring-sidebar)与 [React Bits Animated List](https://reactbits.dev/components/animated-list)，[命令菜单](apps/web/src/projects/Commands.vue)让高亮跟随方向键，跨多行时直接定位。
- **切换内容。** 参考 [Motion Primitives Transition Panel](https://github.com/ibelick/motion-primitives/blob/main/components/core/transition-panel.tsx)、[Cult UI Direction Aware Tabs](https://www.cult-ui.com/docs/components/direction-aware-tabs) 和 [Animate UI](https://animate-ui.com/docs/vue/primitives/animate-ui/tabs)。同级切换可沿顺序移动指示条，进入子页时只过渡变化的区域，保留导航和标题位置。
- **拖入与上传。** 借鉴 [Aceternity File Upload](https://ui.aceternity.com/components/file-upload) 和[顶稿队列](https://dinggao.design/?block=motion-download-queue-bar)。拖入时突出目标文件夹，放下后交给[上传队列](apps/web/src/files/UploadTray.vue)显示真实进度。允许上传与允许预览分开判断，无法预览时提供按原名下载。

可用 [Libraries.dev](https://libraries.dev/) 比较同类交互，沿用 Vue 和已有样式。按压、快速反馈、普通切换、较大位移分别可从 `--press`、`--fast`、`--normal`、`--settle` 开始试。连续点击应立即响应，开启减少动效后，仍能靠文字、位置和焦点辨认结果。

## 改完后走一遍

按改动范围选场景。借鉴 [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 检查层级和对比度，用 [Impeccable](https://github.com/pbakaus/impeccable) 检查边界内容，用 [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) 复核键盘路径。

- 窄窗、125% 字号、深浅主题下试空数据、同前缀长名和密集数据。主操作可见，弹层留在视口内。
- 只用键盘打开、切换、返回，再快速反向操作。焦点可见，弹层无残留，操作只作用于当前对象。
- 涉及 Windows 时，断网重启再重连。核对[同步状态](apps/web/src/desktop/SyncStatus.vue)能区分本地待同步和云端已确认，目录可见时仍能判断原文件是否已缓存。冲突有处理入口，切换账号或撤权后不展示无权内容。
