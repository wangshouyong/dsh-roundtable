/**
 * 收敛判定：把"这轮算不算收敛"变成可断言的纯函数。
 *
 * 为什么必须是纯函数、不能调模型：
 * - "够不够格算结论"如果交给模型，就不可回归——同一批输入两次运行可能给两个答案，
 *   于是这条判据永远没法写测试，也就永远没人在意；
 * - 模型只负责**语义支撑**（这句话是不是这些事实概括出来的，见 claim-check.ts），
 *   不负责**资格**。
 *
 * 判据（全部可断言）：
 *   1. 每条 active 结论至少有 1 条可解析的 evidenceRef；
 *   2. active 结论里没有被 refuted 的；
 *   3. 未决项必须给出判别测试（什么观察能让它定下来）；
 *   4. 没有结论时，本身就不算收敛。
 */
import type { EvidenceRef } from './evidence.ts'

/** 封闭缺口表；顺序即报告顺序。 */
export type ConvergenceGap =
  | 'single_source'
  | 'missing_evidence'
  | 'refuted_active'
  | 'undecided_without_test'
  | 'no_clusters'

export const CONVERGENCE_GAP_ORDER: readonly ConvergenceGap[] = [
  'single_source',
  'missing_evidence',
  'refuted_active',
  'undecided_without_test',
  'no_clusters',
]

/** 会进 prompt 权威段的状态（与 consensus 的 AUTHORITATIVE_STATUSES 同口径）。 */
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(['active', 'applied', 'done'])

export interface VerdictCluster {
  key: string
  status: string
  /** 这条结论挂的证据；缺失或为空 = 没有依据。 */
  evidenceRefs?: readonly EvidenceRef[]
  /** 是否已被反驳但状态还没降下去。 */
  refuted?: boolean
}

export interface UndecidedItem {
  /** 没定下来的问题（一句话）。 */
  question: string
  /** 判别测试：什么观察能定下来。空 = 没想清楚，不算收敛。 */
  discriminatingTest?: string
}

export interface ConvergenceInput {
  clusters: readonly VerdictCluster[]
  undecided?: readonly UndecidedItem[]
  /**
   * 有依据但只有单一独立来源的结论。
   *
   * 为什么要单独报：三个人读同一个文件说同一句话，独立来源只有一个——
   * 这时候说"缺证据"是错的（证据明明在），说"已确认"更是错的。
   */
  singleSource?: readonly { key: string; sources?: number }[]
}

export interface ConvergenceResult {
  ok: boolean
  gaps: ConvergenceGap[]
  /** 每个缺口对应的对象 key（面板/日志用，不参与判定）。 */
  details: Partial<Record<ConvergenceGap, string[]>>
}

export type Verdict =
  | { kind: 'answer'; answer: string; evidence: EvidenceRef[] }
  | { kind: 'UNDECIDED'; reason: string; discriminatingTest?: string; gaps: ConvergenceGap[] }

/**
 * 收敛判定。确定性：同一输入永远同一输出；不读时钟、不调模型、不联网。
 */
export function isConverged(input: ConvergenceInput): ConvergenceResult {
  const clusters = input.clusters ?? []
  const undecided = input.undecided ?? []
  const gaps: ConvergenceGap[] = []
  const details: Partial<Record<ConvergenceGap, string[]>> = {}

  if (clusters.length === 0 && (input.singleSource?.length ?? 0) === 0) {
    gaps.push('no_clusters')
    details.no_clusters = []
  }

  const active = clusters.filter((cluster) => ACTIVE_STATUSES.has(cluster.status))

  // 有依据但只有一个独立来源：证据在，只是撑不起"确认"。这条要单独说，不能混进"缺证据"。
  const singleSource = (input.singleSource ?? []).map((item) => item.key)
  if (singleSource.length > 0) {
    gaps.push('single_source')
    details.single_source = singleSource
  }

  const missingEvidence = active
    .filter((cluster) => !(cluster.evidenceRefs && cluster.evidenceRefs.length > 0))
    .map((cluster) => cluster.key)
  if (missingEvidence.length > 0) {
    gaps.push('missing_evidence')
    details.missing_evidence = missingEvidence
  }

  const refuted = active.filter((cluster) => cluster.refuted === true).map((cluster) => cluster.key)
  if (refuted.length > 0) {
    gaps.push('refuted_active')
    details.refuted_active = refuted
  }

  const untested = undecided
    .filter((item) => !item.discriminatingTest || !item.discriminatingTest.trim())
    .map((item) => item.question)
  if (untested.length > 0) {
    gaps.push('undecided_without_test')
    details.undecided_without_test = untested
  }

  const ordered = CONVERGENCE_GAP_ORDER.filter((gap) => gaps.includes(gap))
  return { ok: ordered.length === 0, gaps: ordered, details }
}

/**
 * 把收敛判定翻成一个可落库的裁决。
 *
 * 未收敛时**不允许**编一个答案：reason 取第一个缺口，discriminatingTest 取未决项里
 * 第一个有判别测试的（没有就空着——空着本身就是"还没想清楚"的证据）。
 */
export function verdictOf(
  input: ConvergenceInput,
  answer: { text: string; evidence: EvidenceRef[] },
): Verdict {
  const result = isConverged(input)
  if (result.ok) return { kind: 'answer', answer: answer.text, evidence: answer.evidence }
  const first = input.undecided?.find((item) => item.discriminatingTest?.trim())
  return {
    kind: 'UNDECIDED',
    reason: result.gaps[0] ?? 'unknown',
    ...(first?.discriminatingTest ? { discriminatingTest: first.discriminatingTest } : {}),
    gaps: result.gaps,
  }
}
