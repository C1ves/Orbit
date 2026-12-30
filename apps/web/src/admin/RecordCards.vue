<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import type { OpsUser, OpsProject, OpsAgent } from '@orbit/contracts'
import { useAdmin, type Group } from './useAdmin'
import { bytes, count, duration, moment, ratio, timestamp } from './format'
import { grantPreset, grantStatus, recordName, userStatus } from './operations'
import ProjectName from '../projects/ProjectName.vue'
import RecordMark from './RecordMark.vue'
import { LibraryIcon, DocumentIcon, CanvasIcon } from '../shared/productIcons'
import './cards.css'

const props = defineProps<{ group: Group; items: (OpsUser | OpsProject | OpsAgent)[] }>()
const { inspect } = useAdmin()
const title = computed(
  () => ({ users: tr('用户'), projects: tr('项目'), agents: tr('授权') })[props.group],
)
</script>
<template>
  <section class="record-grid" :class="'directory-' + group" :aria-label="title + tr('卡片')">
    <article v-for="item of items" :key="item.id" class="directory-item" :data-record-id="item.id">
      <template v-if="'owner' in item">
        <ProjectName
          action
          :project="item.publicId ? item : { ...item, publicId: String(item.id) }"
          class="directory-trigger"
          :aria-label="tr('查看{0}', item.name)"
          :aria-describedby="'record-summary-' + item.id"
          aria-haspopup="dialog"
          @click="inspect(item.id)"
        >
          <span>#{{ item.id }}</span>
          <span
            >{{ tr('所有者') }} {{ item.ownerName
            }}{{ item.ownerDisabled ? tr('（已停用）') : '' }}</span
          >
          <span v-if="item.archived">{{ tr('已归档') }}</span>
        </ProjectName>
        <div :id="'record-summary-' + item.id" class="directory-project">
          <div class="project-progress">
            <span v-if="item.tasks"
              >{{ tr('完成') }} {{ count(item.done) }} / {{ count(item.tasks) }} {{ tr('项任务') }}</span
            >
            <span v-else>{{ tr('暂无任务') }}</span>
            <strong v-if="item.tasks">{{ ratio(item.done, item.tasks) }}</strong>
          </div>
          <div class="project-track" v-if="item.tasks" aria-hidden="true">
            <i
              :class="{ complete: item.done === item.tasks }"
              :style="{ '--fraction': item.done / item.tasks }"
            ></i>
          </div>
          <div class="directory-materials">
            <span><DocumentIcon />{{ tr('文档') }} {{ count(item.docs) }}</span>
            <span><CanvasIcon />{{ tr('白板') }} {{ count(item.canvases) }}</span>
            <span
              ><LibraryIcon />{{ tr('文件') }} {{ count(item.files)
              }}<template v-if="item.bytes"> · {{ bytes(item.bytes) }}</template></span
            >
          </div>
          <footer>
            <span>{{ count(item.members) }} {{ tr('位成员') }}</span>
            <span :title="timestamp(item.lastActivity)">{{
              item.lastActivity ? tr('最近活跃 ') + moment(item.lastActivity) : tr('暂无协作记录')
            }}</span>
          </footer>
        </div>
      </template>
      <template v-else-if="'admin' in item">
        <span class="directory-portrait" :class="{ online: item.online && !item.disabled }"
          ><RecordMark :item="item"
        /></span>
        <div class="directory-person">
          <div class="directory-line">
            <button
              class="directory-trigger"
              :aria-label="tr('查看{0}', item.name)"
              :aria-describedby="'record-summary-' + item.id"
              aria-haspopup="dialog"
              @click="inspect(item.id)"
            >
              {{ item.name }}
            </button>
            <span
              :class="[
                'directory-state',
                item.disabled ? 'ops-danger' : item.online ? 'success' : 'muted',
              ]"
              >{{ userStatus(item) }}</span
            >
          </div>
          <div :id="'record-summary-' + item.id">
            <div class="directory-byline">
              <span>#{{ item.id }}</span>
              <span :class="{ 'directory-admin': item.admin }">{{
                item.admin ? tr('平台管理员') : tr('普通用户')
              }}</span>
              <span v-if="item.reserved">{{ tr('系统预留') }}</span>
            </div>
            <div v-if="item.joined || item.created || item.grants" class="directory-work">
              <span
                >{{ tr('参与') }} <b>{{ count(item.joined) }}</b></span
              >
              <span
                >{{ tr('创建') }} <b>{{ count(item.created) }}</b></span
              >
              <span
                >{{ tr('授权') }} <b>{{ count(item.grants) }}</b></span
              >
            </div>
            <p v-if="item.lastLogin || item.registered" class="directory-date">
              {{
                item.lastLogin
                  ? tr('最近登录 ') + moment(item.lastLogin)
                  : tr('注册于 ') + moment(item.registered)
              }}
            </p>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="directory-agent">
          <RecordMark :item="item" />
          <div>
            <button
              class="directory-trigger"
              :aria-label="tr('查看{0}', recordName(item))"
              :aria-describedby="'record-summary-' + item.id"
              aria-haspopup="dialog"
              @click="inspect(item.id)"
            >
              {{ recordName(item) }}
            </button>
            <div class="directory-byline">
              #{{ item.id }}<span>{{ grantPreset[item.preset] }}</span>
            </div>
          </div>
          <span class="ops-status" :class="{ success: item.status === 'active' }">{{
            grantStatus[item.status]
          }}</span>
        </div>
        <div :id="'record-summary-' + item.id" class="grant-snapshot">
          <div class="grant-project">{{ item.projectName }}</div>
          <p class="directory-date">
            {{ item.userName }} {{ tr('委托') }}<span> {{ tr('· 项目 #') }}{{ item.project }}</span>
          </p>
          <dl>
            <div>
              <dt>{{ tr('请求') }}</dt>
              <dd>{{ count(item.requests) }}</dd>
            </div>
            <div>
              <dt>{{ tr('失败率') }}</dt>
              <dd :class="{ 'ops-danger': item.failed > 0 }">{{ ratio(item.failed, item.requests) }}</dd>
            </div>
            <div>
              <dt>{{ tr('平均耗时') }}</dt>
              <dd>{{ duration(item.duration) }}</dd>
            </div>
          </dl>
          <footer>
            <span v-if="item.status === 'active'" :title="timestamp(item.expires)"
              >{{ moment(item.expires) }} {{ tr('到期') }}</span
            >
            <span v-else>{{
              item.status === 'expired' ? moment(item.expires) : moment(item.revoked)
            }}</span>
            <span v-if="item.lastUsed">{{ tr('最近使用') }} {{ moment(item.lastUsed) }}</span>
          </footer>
        </div>
      </template>
    </article>
  </section>
</template>
