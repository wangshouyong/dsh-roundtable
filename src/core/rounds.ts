/**
 * 轮次统计：把「这一轮引入了多少新证据」变成可计算的数。
 *
 * 为什么需要它：辩论有效性的唯一机械观测点就是"每轮有没有引入此前没见过的来源"。
 * 没有轮的概念，就只能数总条数——而总条数只会随时间涨，看不出是不是在原地打转。
 *
 * 轮次边界：系统主持发的「本轮开始。」消息。之前的内容算一个开场轮；
 * 全文没有这个标记（老群/自由聊天）就整体算一轮。
 *
 * 纯函数，无 IO。
 */
import type { EvidenceRef } from './evidence.ts'
import type { Message } from './types.ts'

export interface RoundStat {
  /** 从 0 开始；有「本轮开始」标记时，开场轮是 0。 */
  index: number
  startSeq: number
  endSeq: number
  /** 这一轮角色发言条数（不含 system / 弃权）。 */
  personaMessages: number
  /** 这一轮出现过的全部证据（按观察去重）。 */
  evidence: EvidenceRef[]
  /** 首次出现的观察（同一文件的旧版本不算）。 */
  newEvidence: EvidenceRef[]
  /** 首次出现的来源（同一文件换版本不算新来源）。 */
  newSources: EvidenceRef[]
  /** 到这一轮为止累计的独立来源数。 */
  cumulativeSources: number
}

function isRoundStart(message: Message): boolean {
  return message.kind === 'system' && message.text.includes('本轮开始')
}

function seqOf(message: Message, fallback: number): number {
  return typeof message.seq === 'number' ? message.seq : fallback
}

/** 按轮切分消息并统计证据增量。 */
export function buildRounds(messages: readonly Message[]): RoundStat[] {
  const ordered = [...messages]
  const starts: number[] = []
  ordered.forEach((message, index) => {
    if (isRoundStart(message)) starts.push(index)
  })

  const segments: { from: number; to: number }[] = []
  if (starts.length === 0) {
    segments.push({ from: 0, to: ordered.length - 1 })
  } else {
    if (starts[0]! > 0) segments.push({ from: 0, to: starts[0]! - 1 })
    starts.forEach((start, index) => {
      const next = starts[index + 1]
      segments.push({ from: start, to: next === undefined ? ordered.length - 1 : next - 1 })
    })
  }

  const seenObservations = new Set<string>()
  const seenSources = new Map<string, EvidenceRef>()
  const rounds: RoundStat[] = []

  segments.forEach((segment, index) => {
    const slice = ordered.slice(segment.from, segment.to + 1)
    if (slice.length === 0) return
    const evidence = new Map<string, EvidenceRef>()
    const newEvidence: EvidenceRef[] = []
    const newSources: EvidenceRef[] = []
    let personaMessages = 0

    for (const message of slice) {
      if (message.kind !== 'persona' || message.pass) continue
      personaMessages += 1
      for (const ref of message.evidenceRefs ?? []) {
        if (!evidence.has(ref.observationKey)) evidence.set(ref.observationKey, ref)
        if (!seenObservations.has(ref.observationKey)) {
          seenObservations.add(ref.observationKey)
          newEvidence.push(ref)
        }
        if (!seenSources.has(ref.sourceKey)) {
          seenSources.set(ref.sourceKey, ref)
          newSources.push(ref)
        }
      }
    }

    rounds.push({
      index,
      startSeq: seqOf(slice[0]!, segment.from),
      endSeq: seqOf(slice[slice.length - 1]!, segment.to),
      personaMessages,
      evidence: [...evidence.values()],
      newEvidence,
      newSources,
      cumulativeSources: seenSources.size,
    })
  })

  return rounds
}

/** 最近一轮（没有消息时 undefined）。 */
export function lastRound(messages: readonly Message[]): RoundStat | undefined {
  return buildRounds(messages).at(-1)
}
