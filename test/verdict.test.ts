import { describe, expect, it } from 'vitest'
import { CONVERGENCE_GAP_ORDER, isConverged, verdictOf } from '../src/core/verdict.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'

const fileRef = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!

describe('收敛判定', () => {
  it('没有结论就不算收敛', () => {
    const result = isConverged({ clusters: [] })
    expect(result.ok).toBe(false)
    expect(result.gaps).toContain('no_clusters')
  })

  it('active 结论挂了证据 → 收敛', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef] }],
    })
    expect(result.ok).toBe(true)
    expect(result.gaps).toEqual([])
  })

  it('active 结论没有证据 → missing_evidence，并指出是哪个簇', () => {
    const result = isConverged({ clusters: [{ key: 'B1', status: 'active' }] })
    expect(result.ok).toBe(false)
    expect(result.gaps).toContain('missing_evidence')
    expect(result.details.missing_evidence).toEqual(['B1'])
  })

  it('有证据但只有一个独立来源 → single_source，不是 missing_evidence', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef] }],
      singleSource: [{ key: 'B1', sources: 1 }],
    })
    expect(result.ok).toBe(false)
    expect(result.gaps).toContain('single_source')
    expect(result.gaps).not.toContain('missing_evidence')
    expect(result.details.single_source).toEqual(['B1'])
  })

  it('candidate 不需要证据（它本来就不是结论）', () => {
    const result = isConverged({ clusters: [{ key: 'B2', status: 'candidate' }] })
    expect(result.gaps).not.toContain('missing_evidence')
  })

  it('active 但已被反驳 → refuted_active', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef], refuted: true }],
    })
    expect(result.ok).toBe(false)
    expect(result.details.refuted_active).toEqual(['B1'])
  })

  it('未决项没有判别测试 → undecided_without_test', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef] }],
      undecided: [{ question: '哪个方案更快' }],
    })
    expect(result.ok).toBe(false)
    expect(result.details.undecided_without_test).toEqual(['哪个方案更快'])
  })

  it('未决项给了判别测试 → 不算缺口', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef] }],
      undecided: [{ question: '哪个方案更快', discriminatingTest: '跑同一份基准测 p95' }],
    })
    expect(result.ok).toBe(true)
  })

  it('缺口顺序恒等于封闭表', () => {
    const result = isConverged({
      clusters: [{ key: 'B1', status: 'active', refuted: true }],
      undecided: [{ question: 'q' }],
    })
    expect(result.gaps).toEqual(CONVERGENCE_GAP_ORDER.filter((gap) => result.gaps.includes(gap)))
  })

  it('确定性：同输入两次结果一致', () => {
    const input = { clusters: [{ key: 'B1', status: 'active' }] }
    expect(JSON.stringify(isConverged(input))).toBe(JSON.stringify(isConverged(input)))
  })
})

describe('裁决对象', () => {
  it('收敛 → answer 带证据', () => {
    const verdict = verdictOf(
      { clusters: [{ key: 'B1', status: 'active', evidenceRefs: [fileRef] }] },
      { text: '按 A 方案做', evidence: [fileRef] },
    )
    expect(verdict.kind).toBe('answer')
    if (verdict.kind === 'answer') expect(verdict.evidence).toHaveLength(1)
  })

  it('未收敛 → UNDECIDED，不编答案', () => {
    const verdict = verdictOf(
      { clusters: [{ key: 'B1', status: 'active' }] },
      { text: '', evidence: [] },
    )
    expect(verdict.kind).toBe('UNDECIDED')
    if (verdict.kind === 'UNDECIDED') {
      expect(verdict.reason).toBe('missing_evidence')
      expect(verdict.discriminatingTest).toBeUndefined()
    }
  })

  it('未决项有判别测试时带进裁决', () => {
    const verdict = verdictOf(
      { clusters: [{ key: 'B1', status: 'active' }], undecided: [{ question: 'q', discriminatingTest: '跑基准' }] },
      { text: '', evidence: [] },
    )
    expect(verdict.kind).toBe('UNDECIDED')
    if (verdict.kind === 'UNDECIDED') expect(verdict.discriminatingTest).toBe('跑基准')
  })
})
