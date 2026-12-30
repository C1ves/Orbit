import * as contracts from '@orbit/contracts'
import { tr } from './i18n'

// Keep protocol keys stable. Resolve their captions at render time.
function labels<K extends string>(source: Record<K, string>) {
  const result = {} as Record<K, string>
  for (const key of Object.keys(source) as K[]) {
    Object.defineProperty(result, key, { enumerable: true, get: () => tr(source[key]) })
  }
  return result
}
export const states = labels(contracts.states)
export const roles = labels(contracts.roles)
export const events = labels(contracts.events)
export const actions = labels(contracts.actions)
export const skills = labels(contracts.skills)
export const agentScopes = labels(contracts.agentScopes)
export const agentPresetLabels = labels(contracts.agentPresetLabels)
export const fileKinds = labels(contracts.fileKinds)
