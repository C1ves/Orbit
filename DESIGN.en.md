# Orbit interface design

[中文](DESIGN.md) · **English**

**Orbit — Your team’s shared space.**

We want every small team to have a reliable workspace that feels comfortable to use.

Start with the [product principles](PRODUCT.en.md). We design for groups of 2–20 people. A project defines what the team shares. Show documents and files when there are no tasks. Emphasize progress when people need to divide work. When a document and a few references are enough, make those actions easy to find.

A team member opening a project should immediately recognize it. An administrator opening a user record needs to confirm whose account they are changing. Before editing a screen, identify the decision the user needs to make. Check whether the most prominent element helps them make it.

## Grouping content

| Goal | Preferred layout | Watch for |
| --- | --- | --- |
| Return to personal space | Use horizontal [personal navigation](apps/web/src/projects/HomeNav.vue). Open **My projects** first. Show just the selected view for tasks, direct messages, project messages or friends. | A home page crowded with summaries, invitation forms and repeated counts |
| Resume a project | Give the [project card](apps/web/src/projects/ProjectDirectory.vue) room for its name, role and progress or resource count. The whole card returns to the last location. | Repeated toolbars crowding out project names |
| Download a client | Give the [portable Windows download](apps/web/src/downloads/DownloadPage.vue) and checksum priority. Expand instructions on demand. Align the two CLI rows by platform, file details, checksum and download. Update the sign-in command when the platform changes. | Identical large cards that make each option hard to distinguish |
| Find messages across projects | Reuse the project mark and name in the [message center](apps/web/src/messages/MessageCenter.vue). Count unread messages by project, open mentions at the right message and keep reading positions with the account. | Marking everything read when a panel opens, or giving every message a floating card |
| Find a person or check access | Show names and avatars in the [admin directory](apps/web/src/admin/RecordCards.vue) and flag unusual states in context. Align fields in a table for comparisons across users. | A separate card for each number, role and date |
| Read documents, activity or a schedule | Keep text continuous. Align events by time and separate dates and groups with space. | Borders and shadows that interrupt the sequence |

Remove a border and see whether headings, alignment and spacing still lead the eye to the next action. Keep the lighter version when they do. [Notion Gallery](https://www.notion.com/help/galleries) and [Vercel Project Cards](https://vercel.com/changelog/customizable-widgets-for-project-cards) illustrate how to choose fields and summarize a project. Use [Taste Skill](https://github.com/Leonxlnx/taste-skill) and [Anthropic Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) to review decoration. A project mark, actual progress or extra space may be more useful.

## Personal space and projects

[Personal space](apps/web/src/projects/Home.vue) helps people decide where to go. The [project workspace](apps/web/src/projects/Workspace.vue) keeps a team working together within one project. Navigation and content width change as people move between those two views.

- Use horizontal navigation and a centered content area in personal space. Show projects first, starting with the last one opened on this device. One project can fill the row. Two can sit side by side. Add search and filters as the list grows. An empty account should offer **Create** and **Join** immediately.
- Expand the [project mark](apps/web/src/shared/ProjectMark.vue) into a light orbital cover in personal space. Use a small icon inside the project. Keep the graphic and color consistent across renames, searches and reordering. Limit hover feedback to the mark, arrow and card. Respond immediately to a press.
- Keep tools, the project switcher and search on the left inside a project. Give the remaining width to the canvas, board or editor. Clicking the Orbit logo returns to personal space. The personal and project selection indicators move horizontally and vertically respectively. On rapid changes, continue from the indicator's current position.
- Order personal tasks by date. On wide screens, show contacts and conversations together. On narrow screens, show one conversation at a time. Give project messages their own unread and mention filters and handle friend requests separately. Show counts at their respective entry points in personal space. Collect project notifications in the message center. Previews must preserve reading positions. Use the same setting to hide message bodies in both kinds of conversation.
- Teams sharing documents may have no tasks for weeks. Show real document and file counts. Loading the home page should not fetch task details, recent resources or chat content. Hide inaccessible content offline and after revocation. Make local copies and pending changes easy to identify.

**Design references.** [Notion's sidebar](https://www.notion.com/help/navigate-with-the-sidebar) and [Linear's My Issues](https://linear.app/docs/my-issues) distinguish frequent personal work from a full directory. [Feishu message groups](https://www.feishu.cn/hc/zh-CN/articles/212254138442-消息分组上手指南) and [Slack's guide to direct messages and activity](https://slack.com/help/articles/360059928654-How-to-use-Slack--your-quick-start-guide) separate contacts, project conversations and mentions. Orbit uses fixed groups to avoid setup work for small teams. Follow the available-width principle in [Windows list and details](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/list-details) when moving between one and two columns. The [Dinggao sidebar](https://dinggao.design/design/motion-spring-sidebar) and [message action bar](https://dinggao.design/design/motion-emoji-quick-bar) show how to give local feedback while keeping the page stable.

## Details worth checking

**Project directory.** On the same machine, compare an empty account, one project, four projects and several long names. Give frequent actions more room when there is one project. Arrange four projects in two rows when two columns fit. Use the actual card width to decide whether the mark and name fit on one line. When a full shortcut bar is visible, place counts next to the role and avoid repeating actions.

**Finding a project.** Show the status filter only if there are different states. Keep search visible for long lists or duplicate names. Let controls wrap with the available width so the first screen still shows content. On a profile, prioritize the person's identity or shared projects. Keep the search field in place as results shrink. Check groups with no tasks, classes with the same name, multiple simultaneous mentions and large text. Detect duplicate names across the entire project list so filtered tasks and mentions keep their identifying numbers. For work across projects, put the deadline beside the title, with separate lines for the body and source.

**Account menu.** Four short buttons once contributed their combined width to `max-content`, producing a 384px menu for a 192px trigger. The [menu styles](apps/web/src/workspace.css) give each button its own row with `display: flex`. The widest item determines the content width. The [account trigger](apps/web/src/projects/Workspace.vue) sets `minWidth: 0` to remove the generic 208px minimum. [Popup placement](apps/web/src/shared/floating.ts) still accounts for the actual trigger and viewport. Match the trigger in the original case and allow longer labels to expand. Check the opening direction and animation origin near screen edges.

**Long names.** Compare “East China warehouse modernization · Hangzhou review” and “East China warehouse modernization · Ningbo review” side by side. [ProjectName](apps/web/src/projects/ProjectName.vue) keeps both ends of the name and avoids splitting grapheme clusters. Regular cards offer a button to expand the name. Compact views show the full name in details. Use identifying numbers for exact duplicates. Wrap secondary information before taking space away from names, states and actions.

**User details.** Lead with identity and permissions in the [details dialog](apps/web/src/admin/OpsDetail.vue). Group related projects and security events. Stack them in reading order on narrow screens. Preserve the window position when moving between records and clear any pending confirmation. When the last record is reached using a header control, move focus to an available button. Returning from [related projects](apps/web/src/admin/UserRelations.vue) restores filters, scroll position and the original trigger. Esc closes just the top layer. See [Interface Design](https://github.com/Dammyjay93/interface-design) for action hierarchy and [Garden Web Design Engineer](https://github.com/ConardLi/garden-skills/tree/main/skills/web-design-engineer) for reviewing the complete flow.

## Type, spacing and icons

When a member has no photo, use the first recognizable grapheme of the nickname, including composite emoji. Keep avatars circular and project marks square with rounded corners. Different people may share an avatar and display name. Confirm the username and project before assignment or authorization.

Use [tokens.css](apps/web/src/tokens.css). At the default scale, use 14px for body text, 15px for long passages, 12–13px for supporting text and 18–21px for headings. Use the existing rem variables so type follows [display settings](apps/web/src/shared/display.ts). Try 4–8px within a group and 16–24px between groups, then adjust for density. See [Carbon spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview).

Use semantic variables such as `--ink`, `--sub` and `--surface` in both themes. Compare outlines and fills in [Keyline](https://keylineicons.com/blog/1000-free-shadcn-ui-icons-in-four-styles) and localized motion in [D2](https://icons.d2studio.dev/animated). [Orbit icons](apps/web/src/shared/productIcons.css) use outlines by default and selective emphasis when active. Check them at their actual size for merged strokes. Keep accessible names on icon buttons. Avoid repeated tooltips when the sidebar opens and closes.

## Showing change through motion

- **Press and selection.** [Press feedback](apps/web/src/shared/press.ts) gives the graphic a brief bounce while the text and hit target stay still. Like the [Dinggao sidebar](https://dinggao.design/design/motion-spring-sidebar) and [React Bits Animated List](https://reactbits.dev/components/animated-list), the [command menu](apps/web/src/projects/Commands.vue) follows arrow keys with a highlight. Jump directly when skipping several rows.
- **Switching views.** See [Motion Primitives Transition Panel](https://github.com/ibelick/motion-primitives/blob/main/components/core/transition-panel.tsx), [Cult UI Direction Aware Tabs](https://www.cult-ui.com/docs/components/direction-aware-tabs) and [Animate UI](https://animate-ui.com/docs/vue/primitives/animate-ui/tabs). Move the indicator in order between peers. When entering a child view, transition only the area that changes and keep navigation and headings in place.
- **Drag and upload.** [Aceternity File Upload](https://ui.aceternity.com/components/file-upload) and the [Dinggao queue](https://dinggao.design/?block=motion-download-queue-bar) illustrate drag feedback. Highlight the destination folder during drag and let the [upload queue](apps/web/src/files/UploadTray.vue) show actual progress after drop. Check permission to upload and support for previews separately. Offer the original filename for downloads when a preview is unavailable.

Compare similar interactions on [Libraries.dev](https://libraries.dev/). Use the existing Vue components and styles. Start with `--press` for a press, `--fast` for quick feedback, `--normal` for ordinary transitions and `--settle` for larger movements. Respond immediately to repeated clicks. With reduced motion enabled, text, position and focus should still communicate the outcome.

## Checking a change

Choose scenarios that match the change. Use [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) to review hierarchy and contrast, [Impeccable](https://github.com/pbakaus/impeccable) for edge cases and [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) for keyboard paths.

- Check empty, crowded and similarly named content at narrow widths, 125% text size and in both themes. Keep primary actions visible and popups inside the viewport.
- Use only the keyboard to open, switch and go back. Quickly reverse direction. Check focus visibility, closed layers and the target of each action.
- For Windows, restart offline and reconnect. Check that [sync status](apps/web/src/desktop/SyncStatus.vue) distinguishes pending local changes from server confirmation. People must be able to tell whether a listed file is cached. Give conflicts a clear resolution path and hide inaccessible content after account changes or revocation.
