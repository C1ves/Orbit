import { createApp } from 'vue'
import { createRouter } from 'vue-router'
import App from './App.vue'
import Auth from './auth/Auth.vue'
import Home from './projects/Home.vue'
import ProjectLayout from './projects/ProjectLayout.vue'
import Board from './tasks/BoardView.vue'
import { bindRouter } from './projects/panels'
import { me } from './auth/session'
import { createOrbitHistory, resolveLink } from './routeHistory'
import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-sc'
import './tokens.css'
import './base.css'
import './workspace.css'
import './tasks/tasks.css'
import './shared/display.css'
import './desktop/window.css'
const editor = () => import('./editors/Editors.vue')
const { history, followLinks } = createOrbitHistory()
const router = createRouter({
  history,
  routes: [
    { path: '/login', name: 'login', component: Auth },
    { path: '/download', name: 'download', component: () => import('./downloads/DownloadPage.vue') },
    { path: '/device', name: 'device', component: () => import('./auth/device/DevicePage.vue') },
    { path: '/', name: 'home', component: Home },
    { path: '/p/:key/:view?/:item?', name: 'link', component: { render: () => null } },
    {
      path: '/:p(\\d+)',
      component: ProjectLayout,
      children: [
        { path: '', redirect: (to) => '/' + to.params.p + '/board' },
        { path: 'board', name: 'board', component: Board },
        {
          path: 'discussion',
          name: 'discussion',
          component: () => import('./messages/DiscussionView.vue'),
        },
        { path: 'doc/:resource?', name: 'doc', component: editor, props: { kind: 'doc' } },
        { path: 'canvas/:resource?', name: 'canvas', component: editor, props: { kind: 'canvas' } },
        { path: 'files/:folder?', name: 'files', component: () => import('./files/FilesView.vue') },
        { path: 'members', redirect: (to) => '/' + to.params.p + '/settings/members' },
        {
          path: 'settings/:section?',
          name: 'project-settings',
          component: () => import('./projects/settings/Settings.vue'),
        },
        { path: 'pi', name: 'pi', component: () => import('./assistant/Assistant.vue') },
      ],
    },
    {
      path: '/admin',
      component: () => import('./admin/Platform.vue'),
      children: [
        { path: '', name: 'overview', component: () => import('./admin/Overview.vue') },
        { path: 'models', redirect: '/admin/settings' },
        { path: 'users/:id?', name: 'users', component: () => import('./admin/Operations.vue') },
        { path: 'projects/:id?', name: 'projects', component: () => import('./admin/Operations.vue') },
        { path: 'agents/:id?', name: 'agents', component: () => import('./admin/Operations.vue') },
        { path: 'settings', name: 'settings', component: () => import('./admin/Policy.vue') },
        { path: 'calls', name: 'calls', component: () => import('./admin/Usage.vue') },
        { path: 'audit', name: 'audit', component: () => import('./admin/Records.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
router.beforeEach((to, from) => {
  // A device authorization always starts with manual short-code entry.
  // Keep the sign-in return path free of query parameters and fragments.
  if (to.name === 'device' && to.fullPath !== '/device') return { path: '/device', replace: true }
  if (to.name === 'login' && from.name === 'device' && !me.value && to.query.next !== '/device')
    return { name: 'login', query: { next: '/device' }, replace: true }
  if (me.value && to.path.startsWith('/admin') && !me.value.admin) return '/'
  if (
    !me.value &&
    (from.name === 'login' || from.name === 'download') &&
    to.name !== 'login' &&
    to.name !== 'download'
  )
    return false
  if (me.value && to.name === 'link') return resolveLink(router, to.fullPath)
})
bindRouter(router)
followLinks(router)
createApp(App).use(router).mount('#app')
