import { tr, locale } from '../i18n'
import { computed } from 'vue'
import { date, dateTime } from './time'

const digits = computed(() => new Intl.NumberFormat(locale.value))
export const count = (value: number | null) => (value === null ? '—' : digits.value.format(value))
export const ratio = (value: number, base: number) =>
  base
    ? (value / base).toLocaleString(locale.value, { style: 'percent', maximumFractionDigits: 1 })
    : '—'
export const duration = (ms: number | null) =>
  ms == null ? '—' : ms >= 1000 ? (ms / 1000).toFixed(2) + tr(' 秒') : Math.round(ms) + tr(' 毫秒')
export function bytes(value: number | null) {
  if (value === null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return value.toLocaleString(locale.value, { maximumFractionDigits: 1 }) + ' ' + units[i]
}
export function moment(value: string | null) {
  if (!value) return tr('未记录')
  return date(value).slice(0, 4) === date().slice(0, 4) ? dateTime(value) : date(value)
}
export function timestamp(value: string | null) {
  return value ? date(value) + ' ' + dateTime(value).slice(-5) : tr('未记录')
}
