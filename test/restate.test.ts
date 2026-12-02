import { describe, expect, it } from 'vitest'
import { makeEvidenceRef } from '../src/core/evidence.ts'
import { restatedEvidence } from '../src/core/restate.ts'
import type { Fact, Message } from '../src/core/types.ts'

const refA = makeEvidenceRef('file', 'D:/x/a.ts', 'h1')!
const refB = makeEvidenceRef('file', 'D:/x/b.ts', 'h2')!
const refC = makeEvidenceRef('file', 'D:/x/c.ts', 'h3')!

const fact: Fact = {
  factId: 'f1',
  kind: 'decision',
  text: '证据指纹绑内容不绑路径，路径仅作来源身份元数据，不进指纹 hash',
  owner: '架构师',
  seq: 1,
  at: 0,
  source: 'extractor',
  confidence: 0.5,
  sourceMessageSeq: 10,
}

function message(seq: number, authorName: string, text: string, refs = [refA]): Message {
  return {
    id: 'm' + seq,
    threadId: 't1',
    seq,
    kind: 'persona',
    authorName,
    text,
    createdAt: seq * 1000,
    evidenceRefs: refs,
  }
}

describe('重申归集（证据往结论上补）', () => {
  it('同一发言人复述 → 证据并到既有结论', () => {
    const messages = [
      message(20, '架构师', '我读了 probe-notes-3.ts，用同样的措辞再表态：证据指纹绑内容不绑路径，路径仅作来源身份元数据，不进指纹 hash。'),
    ]
    const extra = restatedEvidence([fact], messages)
    expect(extra.get('f1')).toEqual([refA])
  })

  it('别人说同样的话 → 不归集（人头不算来源）', () => {
    const messages = [
      message(21, '前端工程师', '证据指纹绑内容不绑路径，路径仅作来源身份元数据，不进指纹 hash。'),
    ]
    expect(restatedEvidence([fact], messages).size).toBe(0)
  })

  it('同一发言人说无关内容 → 不归集', () => {
    const messages = [message(22, '架构师', '今天的排期要不要往后挪一天？', [refC])]
    expect(restatedEvidence([fact], messages).size).toBe(0)
  })

  it('原始来源那条消息不重复计入', () => {
    const messages = [
      message(10, '架构师', '证据指纹绑内容不绑路径，路径仅作来源身份元数据，不进指纹 hash', [refA]),
      message(30, '架构师', '再说一次：证据指纹绑内容不绑路径，路径仅作来源身份元数据，不进指纹 hash', [refB]),
    ]
    const extra = restatedEvidence([fact], messages)
    expect(extra.get('f1')).toEqual([refB])
  })
})
