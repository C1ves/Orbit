import type { ThinkingContent } from '@earendil-works/pi-ai'
import type { ChatMessage } from '@orbit/contracts'
import type { Turn } from './prompt.ts'
import { digest } from '../db.ts'

type Entry = {
  project: number
  thread: number
  receiver: string
  epoch: number
  answer: string
  expires: number
  blocks: ThinkingContent[]
}

// Protocol-private continuation state is optional, bounded and confined to
// this server instance. Never serialize these blocks into chat, exports, usage
// or audit. A cache miss starts a fresh request from visible material.
export function protocolMemory() {
  const entries = new Map<number, Entry>()
  function prune() {
    const now = Date.now()
    for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id)
  }
  const timer = setInterval(prune, 60000)
  timer.unref()
  return {
    read(thread: number, receiver: string, epoch: number, origins: Map<Turn, ChatMessage>) {
      prune()
      const replay = new Map<Turn, ThinkingContent[]>()
      // Only rows the caller already authorized for this account, thread and
      // scope are candidates. Never replay a forwarded or compressed answer.
      for (const [turn, row] of origins) {
        if (row.role !== 'assistant' || row.receiver !== receiver) continue
        const entry = entries.get(row.id)
        if (
          entry?.thread === thread &&
          entry.receiver === receiver &&
          entry.epoch === epoch &&
          entry.answer === digest(turn.content)
        )
          replay.set(turn, entry.blocks)
      }
      return replay
    },
    put(
      project: number,
      thread: number,
      receiver: string,
      epoch: number,
      id: number,
      answer: string,
      blocks: ThinkingContent[],
    ) {
      if (!blocks.length || Buffer.byteLength(JSON.stringify(blocks)) > 128 * 1024) return
      while (entries.size >= 128) entries.delete(entries.keys().next().value!)
      entries.set(id, {
        project,
        thread,
        receiver,
        epoch,
        answer: digest(answer),
        expires: Date.now() + 15 * 60000,
        blocks,
      })
    },
    clear(thread: number) {
      for (const [id, entry] of entries) if (entry.thread === thread) entries.delete(id)
    },
    clearProject(project: number) {
      for (const [id, entry] of entries) if (entry.project === project) entries.delete(id)
    },
    close() {
      clearInterval(timer)
      entries.clear()
    },
  }
}
