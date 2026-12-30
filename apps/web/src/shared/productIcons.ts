import { h, type FunctionalComponent } from 'vue'
import './productIcons.css'

// Orbit navigation and object marks share a 24-unit grid. Each path with a
// fill is closed so it can safely change emphasis without changing geometry.
type Part = readonly [string, 'tone' | 'solid' | 'paper' | 'line', 'detail'?]
export const mark = (name: string, ...parts: Part[]) => {
  const render: FunctionalComponent = () =>
    h(
      'svg',
      {
        class: ['product-icon', 'glyph-' + name],
        viewBox: '0 0 24 24',
        width: 20,
        height: 20,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      parts.map(([d, finish, motion]) =>
        h('path', { d, class: ['glyph-' + finish, motion && 'glyph-' + motion] }),
      ),
    )
  render.displayName = 'Orbit' + name
  return render
}

export const BoardIcon = mark(
  'board',
  [
    'M2.25 9Q2.25 3.5 7.75 3.5H16.25Q21.75 3.5 21.75 9V15Q21.75 20.5 16.25 20.5H7.75Q2.25 20.5 2.25 15Z',
    'paper',
  ],
  ['M7.5 8V15.75M16.5 8V13.25', 'line'],
  ['M12 8V11.25', 'line', 'detail'],
)
const page =
  'M4 8Q4 2.5 9 2.5H13.2Q14.7 2.5 15.8 3.6L18.9 6.7Q20 7.8 20 9.3V16Q20 21.5 15 21.5H9Q4 21.5 4 16Z'
export const DocumentIcon = mark(
  'doc',
  [page, 'paper'],
  ['M13.5 2.8V6Q13.5 9 16.5 9H19.8', 'tone'],
  ['M8.25 12H15.75M8.25 16H13.25', 'line', 'detail'],
)
export const CanvasIcon = mark(
  'canvas',
  ['M12 3.5H8Q2.5 3.5 2.5 9V15Q2.5 20.5 8 20.5H14Q19.5 20.5 19.5 15V13', 'paper'],
  ['M6 16Q8.8 12.4 10 15.25', 'line'],
  [
    'M18.2 3.1Q19.6 1.7 21 3.1Q22.4 4.5 21 5.9L15 11.9L11.2 12.9L12.2 9.1Z M16.9 4.4L19.7 7.2',
    'tone',
    'detail',
  ],
)
export const LibraryIcon = mark(
  'files',
  ['M2.25 12V7Q2.25 3.5 6 3.5H8.4Q10 3.5 11.2 5L12.2 6.25H17.75Q21 6.25 21 9.5V11', 'paper'],
  [
    'M2.25 11.75Q2.25 9.75 4.25 9.75H19.8Q22.2 9.75 21.8 12.25L20.9 17.25Q20.3 20.5 16.75 20.5H6.5Q2.8 20.5 2.55 17Z',
    'tone',
    'detail',
  ],
  ['M7 14H11.75', 'line', 'detail'],
)
export const DiscussionIcon = mark(
  'discussion',
  ['M7 4h10q4.5 0 4.5 4.5V14q0 4.5-4.5 4.5h-5.6l-4.65 2.8v-3Q2.5 17.9 2.5 14V8.5Q2.5 4 7 4Z', 'paper'],
  ['M7.25 9.5h9.5M7.25 13.3h5.5', 'line', 'detail'],
)
export const InboxIcon = mark(
  'inbox',
  [
    'M2.5 12.5l3.1-6.4a3 3 0 0 1 2.7-1.7h7.4a3 3 0 0 1 2.7 1.7l3.1 6.4V16q0 3.6-3.6 3.6H6.1q-3.6 0-3.6-3.6Z',
    'paper',
  ],
  ['M3 12.2h4.85q.77 0 1.15.83c.95 2.16 5.05 2.16 6 0q.38-.83 1.15-.83H21', 'line'],
  ['M9.5 8.4h5', 'line', 'detail'],
)
export const SparkIcon = mark(
  'spark',
  [
    'M10.3 4.9C11.7 10.9 12.6 11.9 18.2 13.1Q19.4 13.5 18.2 14C12.6 15.2 11.7 16.2 10.3 21.45Q9.9 22.5 9.4 21.45C8.3 16.2 7.3 15.2 2.2 14Q1 13.5 2.2 13.1C7.3 11.9 8.3 10.9 9.4 4.9Q9.9 3.7 10.3 4.9Z',
    'tone',
  ],
  ['M18.5 1.5Q19 5 22.5 5.5Q19 6 18.5 9.5Q18 6 14.5 5.5Q18 5 18.5 1.5Z', 'solid', 'detail'],
)
export const SettingsIcon = mark(
  'settings',
  ['M3 7H5M13 7H21M3 17H11M19 17H21', 'line'],
  ['M12.5 7A3.5 3.5 0 1 1 5.5 7A3.5 3.5 0 1 1 12.5 7Z', 'tone', 'detail'],
  ['M18.5 17A3.5 3.5 0 1 1 11.5 17A3.5 3.5 0 1 1 18.5 17Z', 'paper'],
)
export const OverviewIcon = mark(
  'overview',
  [
    'M2.5 6Q2.5 2.5 6 2.5H8Q10.5 2.5 10.5 5V10Q10.5 12.5 8 12.5H5Q2.5 12.5 2.5 10Z M13.5 14Q13.5 11.5 16 11.5H19Q21.5 11.5 21.5 14V18Q21.5 21.5 18 21.5H16Q13.5 21.5 13.5 19Z',
    'tone',
  ],
  [
    'M2.5 18Q2.5 15.5 5 15.5H8Q10.5 15.5 10.5 18V19Q10.5 21.5 8 21.5H6Q2.5 21.5 2.5 18Z M13.5 5Q13.5 2.5 16 2.5H18Q21.5 2.5 21.5 6Q21.5 8.5 19 8.5H16Q13.5 8.5 13.5 6Z',
    'paper',
  ],
)
export const PeopleIcon = mark(
  'people',
  ['M13.25 7.25A3.85 3.85 0 1 1 5.55 7.25A3.85 3.85 0 1 1 13.25 7.25Z', 'tone'],
  ['M2.5 18C2.5 12.1 16.4 12.1 16.4 18Q16.4 20.75 9.45 20.75Q2.5 20.75 2.5 18Z', 'paper'],
  [
    'M16 4.75C19.9 4.75 20.2 10.75 16.35 11M18.8 14Q22 14.9 21.5 17.5Q21.25 19.2 19 19.65',
    'line',
    'detail',
  ],
)
export const ProjectsIcon = mark(
  'projects',
  [
    'M6.75 5.5V5Q6.75 2.25 10 2.25H16.75Q21.75 2.25 21.75 7.25V13.25Q21.75 16.25 19 16.25H18.5',
    'line',
    'detail',
  ],
  [
    'M2.25 10.5Q2.25 6 6.75 6H8Q9.3 6 10.5 7.5L11.4 8.5H14.25Q18 8.5 18 12V17Q18 21 14 21H6.75Q2.25 21 2.25 16.5Z',
    'tone',
  ],
  ['M6.25 16.5V14.5M10 16.5V12.5M13.75 16.5V14', 'line'],
)
export const AgentIcon = mark(
  'agent',
  ['M2.5 12Q2.5 6.5 8 6.5H16Q21.5 6.5 21.5 12V15Q21.5 20.5 16 20.5H8Q2.5 20.5 2.5 15Z', 'tone'],
  ['M12 6.5V3.25M10 2.5H14', 'line'],
  [
    'M7 12Q7 11 8 11Q9 11 9 12V15Q9 16 8 16Q7 16 7 15ZM15 12Q15 11 16 11Q17 11 17 12V15Q17 16 16 16Q15 16 15 15Z',
    'solid',
    'detail',
  ],
)
export const PulseIcon = mark(
  'pulse',
  ['M2.5 9Q2.5 2.5 9 2.5H15Q21.5 2.5 21.5 9V15Q21.5 21.5 15 21.5H9Q2.5 21.5 2.5 15Z', 'paper'],
  ['M5.8 12H8.8L11 7.5L13.6 16.5L15.5 12H18.2', 'line', 'detail'],
)
export const ShieldIcon = mark(
  'shield',
  [
    'M12 2.25C10 2.25 3.5 4.8 3.5 7.2V10C3.5 16 7.5 19.6 11 21.3Q12 21.75 13 21.3C16.5 19.6 20.5 16 20.5 10V7.2C20.5 4.8 14 2.25 12 2.25Z',
    'tone',
  ],
  ['M8.45 11.65L10.8 14L15.8 9', 'line', 'detail'],
)
export const HistoryIcon = mark(
  'history',
  ['M3.25 10A9 9 0 1 1 4 16L3 14', 'paper'],
  ['M2.5 5.5V10.25H7.25', 'line'],
  ['M12 7V12L15.5 14.2', 'line', 'detail'],
)
export const StorageIcon = mark(
  'storage',
  ['M2.5 15.25L4.2 7.25Q4.85 4.25 8 4.25H16Q19.15 4.25 19.8 7.25L21.5 15.25', 'paper'],
  ['M6.25 12H17.75A4 4 0 0 1 17.75 20H6.25A4 4 0 0 1 6.25 12Z', 'tone'],
  ['M6.5 16H6.75M10.25 16H10.5', 'line', 'detail'],
)
export const ArchiveIcon = mark(
  'archive',
  ['M4.25 9V16Q4.25 21 9.25 21H14.75Q19.75 21 19.75 16V9Z', 'paper'],
  ['M2 6Q2 3 5 3H19Q22 3 22 6Q22 9 19 9H5Q2 9 2 6Z', 'tone', 'detail'],
  ['M9.5 13.25H14.5', 'line'],
)
export const BinIcon = mark(
  'bin',
  ['M4.5 7L5.3 17.25Q5.65 21.5 9.6 21.5H14.4Q18.35 21.5 18.7 17.25L19.5 7Z', 'paper'],
  ['M9.5 11L9.9 17M14.5 11L14.1 17', 'line'],
  ['M2.5 6.5H21.5M8.25 6.5V5.5Q8.25 2.5 11 2.5H13Q15.75 2.5 15.75 5.5V6.5', 'line', 'detail'],
)
export const SideIcon = mark(
  'side',
  [
    'M2.25 9Q2.25 3.75 7.5 3.75H16.5Q21.75 3.75 21.75 9V15Q21.75 20.25 16.5 20.25H7.5Q2.25 20.25 2.25 15Z',
    'paper',
  ],
  ['M8.5 3.75V20.25H7.5Q2.25 20.25 2.25 15V9Q2.25 3.75 7.5 3.75Z', 'tone', 'detail'],
)
export const CardsIcon = mark(
  'cards',
  [
    'M2.5 6.5Q2.5 3 6 3H8Q10.25 3 10.25 5.25V8Q10.25 10.25 8 10.25H4.75Q2.5 10.25 2.5 8Z M13.75 16Q13.75 13.75 16 13.75H19.25Q21.5 13.75 21.5 16V17.5Q21.5 21 18 21H16Q13.75 21 13.75 18.75Z',
    'tone',
  ],
  [
    'M2.5 16Q2.5 13.75 4.75 13.75H8Q10.25 13.75 10.25 16V18.75Q10.25 21 8 21H6Q2.5 21 2.5 17.5Z M13.75 5.25Q13.75 3 16 3H18Q21.5 3 21.5 6.5V8Q21.5 10.25 19.25 10.25H16Q13.75 10.25 13.75 8Z',
    'paper',
  ],
)
export const TableIcon = mark(
  'table',
  ['M2.5 8Q2.5 3.5 7 3.5H17Q21.5 3.5 21.5 8V16Q21.5 20.5 17 20.5H7Q2.5 20.5 2.5 16Z', 'paper'],
  ['M2.5 9V8Q2.5 3.5 7 3.5H17Q21.5 3.5 21.5 8V9Z', 'tone'],
  ['M2.5 14.75H21.5M9.5 9V20.5', 'line'],
)
