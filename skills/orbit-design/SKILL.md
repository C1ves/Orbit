---
name: orbit-design
description: 在 Orbit Web 和 Windows 客户端设计、修改或评审 Vue 界面时使用，适用于项目与管理页布局、长名称、浮层、图标、动效、键盘交互和本地同步状态。
---

# Orbit 界面改动

1. 先读[产品定位](../../PRODUCT.md)和 [DESIGN.md](../../DESIGN.md)，沿对应链接查看实际组件、样式与状态来源。以小团队使用成本评审方案，先试已有内容与引用的组合，并检查没有待办的项目能否顺畅使用。
2. 明确当前对象、用户要做的决定和完成后的去向。用真实长度的数据比较卡片、对齐行和留白，按任务选布局。
3. 复用现有 Vue 组件和 [设计变量](../../apps/web/src/tokens.css)。保留权限、路由、焦点返回和离线语义。借鉴案例时只取适合当前操作的细节。
4. 依指南末尾的场景实际走通受影响的操作，说明关键取舍和未验证范围。

Web 回归可在仓库根目录运行 `npm run build`，然后按改动选择 `node tests/project-names.mjs`（长名）、`node tests/focus.mjs`（焦点与浮层）或 `node tests/interaction.mjs`（动效）。

改动个人空间时，先看新账号、只有资料的小组和多个同名项目。启动后应先看到「我的项目」，点首张卡片可继续上次的工作。个人空间用顶部横向导航，项目内用左侧工具栏。待办、项目消息、好友对话和好友管理各自独立。检查 1280 × 720、窄窗口和 125% 字号。预览不推进已读，三类未读数互不干扰。用 `node tests/personal-space-browser.mjs` 检查默认入口、内容隔离、上次位置恢复、字号和撤权。用 `node tests/friends-browser.mjs` 与 `node tests/direct-history-browser.mjs` 检查同项目仍需互加、长历史、输入法与草稿隔离。

用 `node tests/home-live.mjs` 验证翻页期间的新增和完成、未读提及及特大字号。改动个人资料时，用 `node tests/profile-live.mjs` 验证共同项目变化、断网和编辑中的草稿。Windows 客户端构建后，`npm run test:windows` 会检查同一账号在桌面端和网页看到的项目、提醒与待办。
