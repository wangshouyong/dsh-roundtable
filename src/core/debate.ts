/**
 * 辩论期的权重与门禁：把"这条结论是第几轮、凭什么升为有效"算清楚。
 *
 * 三条硬口径（对应设计里的规则 2/3/5）：
 * - 权重 = 独立来源数（同 sourceKey 计 1），**只在本轮内归一，不跨轮累加**——
 *   累加会造出先手优势：早赢的人越判越重，那是另一种极化；
 * - 结论属于第几轮 = 它**最新**的那条证据在哪个轮次首次出现（不是它出生的轮次）；
 * - 没有本轮新证据，不允许升 active；允许"立场不变"，但不允许"什么都没引入就把结论改掉"。
 *
 * 纯函数，无 IO、无模型。
 */
import { independentSourceCount, type EvidenceRef } from './evidence.ts'
import type { RoundStat } from './rounds.ts'

export interface ClaimForDebate {
  key: string
  evidenceRefs?: readonly EvidenceRef[]
}

export type PromoteBlock = 'no_evidence' | 'no_new_evidence' | 'single_source'

export interface DebateWeight {
  key: string
  /** 独立来源数（同源计 1）。 */
  weight: number
  /** 结论属于第几轮：最新证据首次出现的轮次；没有任何证据时 undefined。 */
  round?: number
  /** 本轮是否引入了新证据（按 observationKey 判）。 */
  fresh: boolean
}

/** 每条结论属于第几轮：取它所有证据里"首次出现轮次"的最大值。 */
export function claimRounds(
  claims: readonly ClaimForDebate[],
  rounds: readonly RoundStat[],
): Map<string, number> {
  const firstSeen = new Map<string, number>()
  for (const round of rounds) {
    for (const ref of round.newEvidence) {
      if (!firstSeen.has(ref.observationKey)) firstSeen.set(ref.observationKey, round.index)
    }
  }
  const out = new Map<string, number>()
  for (const claim of claims) {
    let latest: number | undefined
    for (const ref of claim.evidenceRefs ?? []) {
      const index = firstSeen.get(ref.observationKey)
      if (index === undefined) continue
      if (latest === undefined || index > latest) latest = index
    }
    if (latest !== undefined) out.set(claim.key, latest)
  }
  return out
}

/**
 * 计算权重。`currentRound` 给定时，`fresh` 表示"本轮的 newEvidence 是否落在它的证据里"。
 * 注意：权重只由这个函数当场算出，调用方不要把它存下来跨轮相加。
 */
export function weighClaims(
  claims: readonly ClaimForDebate[],
  rounds: readonly RoundStat[],
  currentRound?: number,
): DebateWeight[] {
  const attribution = claimRounds(claims, rounds)
  const current = currentRound === undefined ? undefined : rounds.find((round) => round.index === currentRound)
  const freshKeys = new Set((current?.newEvidence ?? []).map((ref) => ref.observationKey))
  return claims.map((claim) => ({
    key: claim.key,
    weight: independentSourceCount(claim.evidenceRefs ?? []),
    ...(attribution.has(claim.key) ? { round: attribution.get(claim.key) } : {}),
    fresh: (claim.evidenceRefs ?? []).some((ref) => freshKeys.has(ref.observationKey)),
  }))
}

/**
 * 能否升为 active。
 *
 * 按顺序判：没有证据 → 没有本轮新证据 → 独立来源不够。
 * 返回第一个不通过的原因，方便在面板上写清楚"为什么它还是待确认"。
 */
export function canPromote(
  claim: ClaimForDebate,
  options: { newObservationKeys: ReadonlySet<string>; minSources?: number },
): { ok: boolean; reason?: PromoteBlock } {
  const refs = claim.evidenceRefs ?? []
  if (refs.length === 0) return { ok: false, reason: 'no_evidence' }
  if (!refs.some((ref) => options.newObservationKeys.has(ref.observationKey))) {
    return { ok: false, reason: 'no_new_evidence' }
  }
  if (independentSourceCount(refs) < (options.minSources ?? 1)) {
    return { ok: false, reason: 'single_source' }
  }
  return { ok: true }
}
