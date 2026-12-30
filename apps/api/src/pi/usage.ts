import { one, Problem, type DB } from '../db.ts'
import type { Meter } from './run.ts'
import { ZodError } from 'zod'
import { connectionMessages } from './network.ts'
export async function reserve(
  db: DB,
  project: number,
  uid: number,
  model: number | null,
  mode: string,
  skill: string,
) {
  return (
    await one(
      db,
      'INSERT INTO ai_calls(uid,model,mode,skill,project) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [uid, model, mode, skill, project],
    )
  ).id as number
}
const outcomes = new Set([
  ...Object.values(connectionMessages),
  '成功',
  '执行中',
  '生成已取消',
  '请求超时',
  '不支持流式响应',
  '未正确回传工具结果',
  '上游连接超时或中断，请重试',
  '上游请求过于频繁，请稍后重试',
  '上游余额不足或计费受限',
  '上游未接受凭据',
  '超出模型上下文，已保留生成内容',
  '上游请求失败，请检查模型与接口配置',
  '生成失败，请检查模型配置后重试',
  '会话保存失败',
  '模型未能读取图片，请换用支持识图的模型或缩小选区',
])
export const safeOutcome = (result: string) => (outcomes.has(result) ? result : '请求未完成')
export async function finish(db: DB, project: number, id: number, usage: Meter, result: string) {
  await db.query(
    'UPDATE ai_calls SET duration=greatest(0,extract(epoch FROM now()-created)*1000)::int,result=$2,tokens=$3,searches=$4 WHERE id=$1 AND project=$5',
    [id, safeOutcome(result), usage.tokens, usage.searches, project],
  )
}
export function safeError(e: unknown, signal: AbortSignal) {
  if (signal.aborted) return signal.reason?.name === 'TimeoutError' ? '请求超时' : '生成已取消'
  if (e instanceof Problem) return e.message
  if (e instanceof Error && e.name === 'TimeoutError') return '请求超时'
  if (e instanceof ZodError) return '模型返回的内容不符合格式要求'
  return '生成失败，请检查模型配置后重试'
}
