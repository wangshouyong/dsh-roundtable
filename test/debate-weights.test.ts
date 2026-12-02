import { describe, expect, it } from 'vitest'
import { canPromote, claimRounds, weighClaims } from '../src/core/debate.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'
import { buildRounds } from '../src/core/rounds.ts'
import type { Message } from '../src/core/types.ts'

const a1 = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!
const a2 = makeEvidenceRef('file', 'D:/x/a.ts', 'v2')!
const b1 = makeEvidenceRef('file', 'D:/x/b.ts', 'v1')!

function msg(seq: number, kind: Message['kind'], text: string, evidenceRefs?: Message['evidenceRefs']): Message {
  return {
    id: `m${seq}`, threadId: 't1', seq, kind,
    authorName: kind === 'system' ? '系统主持' : '敏敏',
    text, createdAt: seq, ...(evidenceRefs ? { evidenceRefs } : {}),
  }
}

const rounds = buildRounds([
  msg(1, 'system', '本轮开始。'),
  msg(2, 'persona', '第一轮', [a1]),
  msg(3, 'system', '本轮开始。'),
  msg(4, 'persona', '第二轮', [b1]),
])

describe('结论属于第几轮', () => {
  it('取最新证据首次出现的轮次', () => {
    const map = claimRounds([
      { key: 'B1', evidenceRefs: [a1, b1] },
      { key: 'B2', evidenceRefs: [a1] },
      { key: 'B3' },
    ], rounds)
    expect(map.get('B1')).toBe(1)
    expect(map.get('B2')).toBe(0)
    expect(map.has('B3')).toBe(false)
  })
})

describe('权重', () => {
  it('同源（同文件两版本）权重是 1，不虚增', () => {
    const [weight] = weighClaims([{ key: 'B1', evidenceRefs: [a1, a2] }], rounds)
    expect(weight?.weight).toBe(1)
  })

  it('两个不同文件权重是 2', () => {
    const [weight] = weighClaims([{ key: 'B1', evidenceRefs: [a1, b1] }], rounds)
    expect(weight?.weight).toBe(2)
  })

  it('fresh 只认本轮首次出现的观察', () => {
    const [first] = weighClaims([{ key: 'B1', evidenceRefs: [a1] }], rounds, 0)
    const [second] = weighClaims([{ key: 'B1', evidenceRefs: [a1] }], rounds, 1)
    expect(first?.fresh).toBe(true)
    expect(second?.fresh).toBe(false)
  })

  it('权重不跨轮累加：同一结论在第二轮里还是它自己的来源数', () => {
    const claim = { key: 'B1', evidenceRefs: [a1] }
    expect(weighClaims([claim], rounds, 0)[0]?.weight).toBe(1)
    expect(weighClaims([claim], rounds, 1)[0]?.weight).toBe(1)
  })
})

describe('升 active 的门禁', () => {
  const newKeys = new Set([b1.observationKey])

  it('没有证据 → no_evidence', () => {
    expect(canPromote({ key: 'B1' }, { newObservationKeys: newKeys })).toEqual({ ok: false, reason: 'no_evidence' })
  })

  it('只有旧证据 → no_new_evidence', () => {
    expect(canPromote({ key: 'B1', evidenceRefs: [a1] }, { newObservationKeys: newKeys }))
      .toEqual({ ok: false, reason: 'no_new_evidence' })
  })

  it('有新证据但独立来源不够 → single_source', () => {
    expect(canPromote({ key: 'B1', evidenceRefs: [b1] }, { newObservationKeys: newKeys, minSources: 2 }))
      .toEqual({ ok: false, reason: 'single_source' })
  })

  it('有新证据且来源够 → 通过', () => {
    expect(canPromote({ key: 'B1', evidenceRefs: [b1] }, { newObservationKeys: newKeys }))
      .toEqual({ ok: true })
  })
})
