import { tr } from '../i18n'
import { CalendarCheck, MessageCircle } from '@lucide/vue'
import { ProjectsIcon, DiscussionIcon, PeopleIcon } from '../shared/productIcons'

export const homeTabs = {
  projects: {
    get label() {
      return tr('我的项目')
    },
    get short() {
      return tr('项目')
    },
    icon: ProjectsIcon,
  },
  agenda: {
    get label() {
      return tr('待办任务')
    },
    get short() {
      return tr('待办')
    },
    icon: CalendarCheck,
  },
  direct: {
    get label() {
      return tr('好友对话')
    },
    get short() {
      return tr('私信')
    },
    icon: MessageCircle,
  },
  inbox: {
    get label() {
      return tr('项目消息')
    },
    get short() {
      return tr('消息')
    },
    icon: DiscussionIcon,
  },
  friends: {
    get label() {
      return tr('好友')
    },
    get short() {
      return tr('好友')
    },
    icon: PeopleIcon,
  },
} as const
