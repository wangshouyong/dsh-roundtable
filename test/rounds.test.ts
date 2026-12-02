import { describe, expect, it } from 'vitest'
import { buildRounds, lastRound } from '../src/core/rounds.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'
import type { Message } from '../src/core/types.ts'

const a1 = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!
const a2 = makeEvidenceRef('file', 'D:/x/a.ts', 'v2')!
const b1 = makeEvidenceRef('file', 'D:/x/b.ts', 'v1')!

function msg(seq: number, kind: Message['kind'], text: string, evidenceRefs?: Message['evidenceRefs']): Message {
  return {
    id: `m${seq}`,
    threadId: 't1',
    seq,
    kind,
    authorName: kind === 'user' ? '你' : kind === 'system' ? '系统主持' : '敏敏',
    text,
    createdAt: seq,
    ...(evidenceRefs ? { evidenceRefs } : {}),
  }
}

describe('轮次切分', () => {
  it('没有「本轮开始」标记时整体算一轮', () => {
    const rounds = buildRounds([msg(1, 'user', '开始'), msg(2, 'persona', '我觉得 A', [a1])])
    expect(rounds).toHaveLength(1)
    expect(rounds[0]?.personaMessages).toBe(1)
  })

  it('按「本轮开始」切成多轮，之前的内容算开场轮', () => {
    const messages = [
      msg(1, 'user', '随便聊'),
      msg(2, 'system', '本轮开始。'),
      msg(3, 'persona', '第一轮观点', [a1]),
      msg(4, 'system', '本轮开始。'),
      msg(5, 'persona', '第二轮观点', [b1]),
    ]
    const rounds = buildRounds(messages)
    expect(rounds).toHaveLength(3)
    expect(rounds[0]?.personaMessages).toBe(0)
    expect(rounds[1]?.evidence.map((ref) => ref.ref)).toEqual(['d:/x/a.ts'])
    expect(rounds[2]?.evidence.map((ref) => ref.ref)).toEqual(['d:/x/b.ts'])
  })
})

describe('证据增量', () => {
  it('同一份材料在第二轮再被引用，不算新证据', () => {
    const messages = [
      msg(1, 'system', '本轮开始。'),
      msg(2, 'persona', 'A', [a1]),
      msg(3, 'system', '本轮开始。'),
      msg(4, 'persona', '还是 A', [a1]),
    ]
    const rounds = buildRounds(messages)
    expect(rounds[0]?.newEvidence).toHaveLength(1)
    expect(rounds[1]?.newEvidence).toHaveLength(0)
    expect(rounds[1]?.cumulativeSources).toBe(1)
  })

  it('同一文件换了版本：算新观察，不算新来源', () => {
    const messages = [
      msg(1, 'system', '本轮开始。'),
      msg(2, 'persona', 'A', [a1]),
      msg(3, 'system', '本轮开始。'),
      msg(4, 'persona', 'A 改了', [a2]),
    ]
    const rounds = buildRounds(messages)
    expect(rounds[1]?.newEvidence).toHaveLength(1)
    expect(rounds[1]?.newSources).toHaveLength(0)
    expect(rounds[1]?.cumulativeSources).toBe(1)
  })

  it('新文件在第二轮出现：新观察 + 新来源都算', () => {
    const messages = [
      msg(1, 'system', '本轮开始。'),
      msg(2, 'persona', 'A', [a1]),
      msg(3, 'system', '本轮开始。'),
      msg(4, 'persona', 'B', [b1]),
    ]
    const rounds = buildRounds(messages)
    expect(rounds[1]?.newEvidence).toHaveLength(1)
    expect(rounds[1]?.newSources).toHaveLength(1)
    expect(rounds[1]?.cumulativeSources).toBe(2)
  })

  it('弃权发言不计入条数', () => {
    const pass: Message = { ...msg(2, 'persona', 'PASS', [a1]), pass: true }
    const rounds = buildRounds([msg(1, 'system', '本轮开始。'), pass])
    expect(rounds[0]?.personaMessages).toBe(0)
    expect(rounds[0]?.evidence).toHaveLength(0)
  })
})

describe('lastRound', () => {
  it('返回最后一轮', () => {
    const messages = [
      msg(1, 'system', '本轮开始。'),
      msg(2, 'persona', 'A', [a1]),
      msg(3, 'system', '本轮开始。'),
      msg(4, 'persona', 'B', [b1]),
    ]
    expect(lastRound(messages)?.index).toBe(1)
  })

  it('没有消息时返回 undefined', () => {
    expect(lastRound([])).toBeUndefined()
  })
})
