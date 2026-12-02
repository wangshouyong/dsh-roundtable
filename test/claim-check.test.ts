import { describe, expect, it } from 'vitest'
import { CLAIM_ISSUE_ORDER, checkClaim } from '../src/core/claim-check.ts'

describe('verbatim：伪造引用', () => {
  it('引用能在来源事实里找到 → 通过', () => {
    const result = checkClaim({ text: '淇淇没有 shell', quote: '没有 shell', facts: [{ text: '淇淇没有 shell', owner: '淇淇' }] })
    expect(result.ok).toBe(true)
  })

  it('引用空白差异不该判伪造', () => {
    const result = checkClaim({ text: '淇淇没有 shell', quote: '没有  shell', facts: [{ text: '淇淇没有 shell', owner: '淇淇' }] })
    expect(result.issues).not.toContain('fabricated_quote')
  })

  it('引用不在任何来源里 → fabricated_quote', () => {
    const result = checkClaim({ text: '淇淇没有 shell', quote: '淇淇跑过全量测试', facts: [{ text: '淇淇没有 shell', owner: '淇淇' }] })
    expect(result.ok).toBe(false)
    expect(result.issues).toContain('fabricated_quote')
    expect(result.details.fabricated_quote).toBeTruthy()
  })

  it('没给 quote 就不判伪造（只是没有可校验的引用）', () => {
    const result = checkClaim({ text: '结论', facts: [{ text: '结论' }] })
    expect(result.issues).not.toContain('fabricated_quote')
  })
})

describe('否定极性', () => {
  it('正文加了否定而来源没有 → negation_flip', () => {
    const result = checkClaim({ text: '淇淇没有权限跑测试', facts: [{ text: '淇淇有权限跑测试', owner: '淇淇' }] })
    expect(result.issues).toContain('negation_flip')
  })

  it('裸“不”也判否定（扩展口径，带豁免）', () => {
    const result = checkClaim({ text: '淇淇不能跑测试', facts: [{ text: '淇淇可以跑测试', owner: '淇淇' }] })
    expect(result.issues).toContain('negation_flip')
  })

  it('正文把否定丢了 → negation_flip', () => {
    const result = checkClaim({ text: '淇淇有 shell 权限', facts: [{ text: '淇淇没有 shell 权限', owner: '淇淇' }] })
    expect(result.issues).toContain('negation_flip')
  })

  it('两边都带否定 → 通过', () => {
    const result = checkClaim({ text: '淇淇没有 shell', facts: [{ text: '淇淇没有 shell', owner: '淇淇' }] })
    expect(result.ok).toBe(true)
  })

  it('混合来源里有一条没否定 → 不判翻转（不假杀）', () => {
    const result = checkClaim({
      text: '淇淇有 shell',
      facts: [{ text: '淇淇没有 shell', owner: '淇淇' }, { text: '淇淇有 shell', owner: '淇淇' }],
    })
    expect(result.issues).not.toContain('negation_flip')
  })
})

describe('时间项（精度包含）', () => {
  it('证据比正文更精确 → 通过', () => {
    const result = checkClaim({ text: '3月5日改的', facts: [{ text: '2026年3月5日改的' }] })
    expect(result.issues).not.toContain('temporal')
  })

  it('正文比证据更精确 → temporal', () => {
    const result = checkClaim({ text: '2026年3月5日改的', facts: [{ text: '3月5日改的' }] })
    expect(result.issues).toContain('temporal')
  })

  it('正文没时间项就不判', () => {
    const result = checkClaim({ text: '改过了', facts: [{ text: '2026年3月5日改的' }] })
    expect(result.issues).not.toContain('temporal')
  })
})

describe('说话人错位', () => {
  it('把观点归给不是来源的人 → speaker_mismatch', () => {
    const result = checkClaim({
      text: '淇淇认为这是 bug',
      facts: [{ text: '这是 bug', owner: '敏敏' }],
      knownOwners: ['淇淇', '敏敏'],
    })
    expect(result.issues).toContain('speaker_mismatch')
  })

  it('只提到名字、没有归因动词 → 不判', () => {
    const result = checkClaim({
      text: '淇淇的方案可以先做',
      facts: [{ text: '方案可以先做', owner: '敏敏' }],
      knownOwners: ['淇淇', '敏敏'],
    })
    expect(result.issues).not.toContain('speaker_mismatch')
  })

  it('归给来源本人 → 不判', () => {
    const result = checkClaim({
      text: '敏敏认为这是 bug',
      facts: [{ text: '这是 bug', owner: '敏敏' }],
      knownOwners: ['淇淇', '敏敏'],
    })
    expect(result.issues).not.toContain('speaker_mismatch')
  })
})

describe('多问题与顺序', () => {
  it('同时命中多个问题，按封闭顺序返回', () => {
    const result = checkClaim({
      text: '淇淇认为 2026年3月5日没有改过',
      quote: '不存在的原话',
      facts: [{ text: '敏敏说 3月5日改过了', owner: '敏敏' }],
      knownOwners: ['淇淇', '敏敏'],
    })
    expect(result.ok).toBe(false)
    expect(result.issues).toEqual(['fabricated_quote', 'negation_flip', 'temporal', 'speaker_mismatch'])
    for (const issue of result.issues) expect(result.details[issue]).toBeTruthy()
  })

  it('结果顺序恒等于封闭表', () => {
    const result = checkClaim({
      text: '淇淇认为没有改过',
      facts: [{ text: '敏敏说改过了', owner: '敏敏' }],
      knownOwners: ['淇淇', '敏敏'],
    })
    const expected = CLAIM_ISSUE_ORDER.filter((issue) => result.issues.includes(issue))
    expect(result.issues).toEqual(expected)
  })
})
