import { tr } from '../i18n'
import {
  unsafeAgentName,
  type OpsUser,
  type OpsProject,
  type OpsAgent,
  type OpsUserDetail,
  type OpsProjectDetail,
  type OpsAgentDetail,
} from '@orbit/contracts'

export function recordName(item: OpsUser | OpsProject | OpsAgent) {
  return 'preset' in item && unsafeAgentName(item.name) ? tr('授权名称已隐藏') : item.name
}

export type Detail = OpsUserDetail | OpsProjectDetail | OpsAgentDetail
export const grantStatus = {
  get active() {
    return tr('有效')
  },
  get expired() {
    return tr('已到期')
  },
  get revoked() {
    return tr('已撤销')
  },
}
export { agentPresetLabels as grantPreset } from '../labels'

const operationLabels: Record<string, string> = {
  get identifyAgent() {
    return tr('验证授权')
  },
  get listProjects() {
    return tr('查看项目')
  },
  get getInbox() {
    return tr('查看待办')
  },
  get getChanges() {
    return tr('同步动态')
  },
  get getTaskContext() {
    return tr('读取任务')
  },
  get findMembers() {
    return tr('查找成员')
  },
  get getCanvas() {
    return tr('读取白板')
  },
  get createDocument() {
    return tr('新建文档')
  },
  get getDocument() {
    return tr('读取文档')
  },
  get getFile() {
    return tr('查看文件信息')
  },
  get getFileText() {
    return tr('提取文件内容')
  },
  get downloadFileVersion() {
    return tr('下载文件版本')
  },
  get uploadFile() {
    return tr('上传文件')
  },
  get publishFileVersion() {
    return tr('发布文件版本')
  },
  get searchResources() {
    return tr('搜索资料')
  },
  get createTask() {
    return tr('创建任务')
  },
  get updateTask() {
    return tr('修改任务')
  },
  get advanceTask() {
    return tr('更新任务状态')
  },
  get addComment() {
    return tr('发表评论')
  },
  get attachDelivery() {
    return tr('关联交付')
  },
  get unmatched() {
    return tr('未知接口')
  },
}
export const operationName = (id: string) =>
  Object.hasOwn(operationLabels, id) ? operationLabels[id] : id
export function userStatus(item: OpsUser) {
  return item.disabled
    ? tr('已停用')
    : item.state !== 'active'
      ? tr('待初始化')
      : item.online
        ? tr('在线')
        : tr('离线')
}

export const actions = {
  get disable() {
    return tr('停用账号')
  },
  get enable() {
    return tr('恢复账号')
  },
  get invalidate() {
    return tr('使会话失效')
  },
  get grant() {
    return tr('授予平台管理员')
  },
  get revoke() {
    return tr('撤销平台管理员')
  },
  get reset() {
    return tr('发起密码重置')
  },
  get storage() {
    return tr('扩容存储')
  },
  get archive() {
    return tr('归档项目')
  },
  get restore() {
    return tr('恢复项目')
  },
  get transfer() {
    return tr('发起异常交接')
  },
  get cancel() {
    return tr('取消交接')
  },
  get revokeGrant() {
    return tr('撤销授权')
  },
}
export type Action = keyof typeof actions

export const impact: Record<Action, string> = {
  get disable() {
    return tr(
      '立即停止云端访问并撤销全部 Agent 授权。离线设备联网后退出，成员关系、内容和历史署名保留。',
    )
  },
  get enable() {
    return tr('恢复后需要本人重新登录。已撤销的 Agent 授权不会恢复。')
  },
  get invalidate() {
    return tr('当前登录会话将失效，离线设备联网后退出。Agent 授权保持不变。')
  },
  get reset() {
    return tr(
      '请本人在 15 分钟内用密码恢复码完成重置。完成前账号保持登录，完成后全部会话和 Agent 令牌失效。',
    )
  },
  get storage() {
    return tr('新上限仅对这个项目生效。单个文件的大小限制不变。')
  },
  get grant() {
    return tr('该用户可管理全站账号、运营和策略，不会自动加入任何项目。所有设备需重新登录。')
  },
  get revoke() {
    return tr('该用户将失去平台管理权限，所有设备需重新登录。项目角色不变。')
  },
  get archive() {
    return tr('项目将转为只读，停止邀请和协作写入。Agent 仍可读取已获授权的资料。')
  },
  get restore() {
    return tr('现有成员可按原权限继续协作。已失效的邀请和授权不会恢复。')
  },
  get transfer() {
    return tr('仅当原所有者无法完成交接时使用。接任人接受后，原所有者转为普通成员。项目成员将收到通知。')
  },
  get cancel() {
    return tr('接任人将不能再接受这份交接，当前所有者不变。')
  },
  get revokeGrant() {
    return tr('这份授权将立即失效，其他授权和委托人的网页登录不受影响。')
  },
}
