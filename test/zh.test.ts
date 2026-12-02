import { describe, expect, it } from 'vitest'
import {
  ZH_NEGATION_MARKERS,
  ZH_STOP,
  cjkRatio,
  hasCjk,
  independentSourceCountOf,
  zhAnaphor,
  zhCorrected,
  zhHedge,
  zhNegated,
  zhNegatedExt,
  zhTemporalSubset,
  zhTemporalTerms,
  zhTokens,
} from '../src/core/zh.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'

const NEG_CHARS = ['不', '没', '未', '无', '别', '非', '否', '甭', '莫', '勿']

describe('停用词表不变量', () => {
  it('每项长度都是 1~2（zhTokens 只产出 1~2 字汉 token）', () => {
    for (const entry of ZH_STOP) {
      expect([1, 2]).toContain(Array.from(entry).length)
    }
  })

  it('不含任何否定标记字符', () => {
    for (const entry of ZH_STOP) {
      for (const ch of NEG_CHARS) {
        expect(entry.includes(ch), `${entry} 含否定字符 ${ch}`).toBe(false)
      }
    }
  })

  it('任何一项都不被 zhNegated 判为否定', () => {
    for (const entry of ZH_STOP) {
      expect(zhNegated(entry), entry).toBe(false)
    }
  })
})

describe('分词', () => {
  it('连续汉字段切字符 bigram', () => {
    expect(zhTokens('我上周去了杭州')).toEqual(['我上', '上周', '周去', '去了', '了杭', '杭州'])
  })

  it('单字段取 unigram，ASCII 段小写原样', () => {
    expect(zhTokens('5 个')).toEqual(['5', '个'])
    expect(zhTokens('PostgreSQL 2026')).toEqual(['postgresql', '2026'])
  })

  it('空串与纯标点不产出 token', () => {
    expect(zhTokens('')).toEqual([])
    expect(zhTokens('，。！')).toEqual([])
  })
})

describe('否定检测', () => {
  it('命中常见否定', () => {
    expect(zhNegated('我没有去过')).toBe(true)
    expect(zhNegated('并非如此')).toBe(true)
    expect(zhNegated('毫无意义')).toBe(true)
    expect(zhNegated('别去了')).toBe(true)
    expect(zhNegated('不用担心')).toBe(true)
  })

  it('词内同形词不误判', () => {
    expect(zhNegated('未来会更好')).toBe(false)
    expect(zhNegated('无论如何')).toBe(false)
    expect(zhNegated('特别重要')).toBe(false)
    expect(zhNegated('区别很大')).toBe(false)
    expect(zhNegated('级别很高')).toBe(false)
    expect(zhNegated('别墅')).toBe(false)
  })

  it('固定说法豁免', () => {
    expect(zhNegated('没问题')).toBe(false)
    expect(zhNegated('没毛病')).toBe(false)
  })

  it('标记表覆盖契约要求的 14 个', () => {
    expect(ZH_NEGATION_MARKERS).toHaveLength(14)
  })
})

describe('扩展否定（裸“不”）', () => {
  it('裸“不”命中', () => {
    expect(zhNegatedExt('不能跑测试')).toBe(true)
    expect(zhNegatedExt('这个方案不去掉缓存')).toBe(true)
  })

  it('豁免表里的词不算否定', () => {
    const exempt = [
      '不错', '差不多', '不仅', '不但', '不少', '不久', '不断', '不同',
      '不过', '不管', '不论', '不如', '不得不', '不能不', '不好意思', '不得了', '不锈钢',
    ]
    for (const word of exempt) expect(zhNegatedExt(word), word).toBe(false)
  })

  it('原版标记仍然命中', () => {
    expect(zhNegatedExt('没有问题')).toBe(true)
    expect(zhNegatedExt('并非如此')).toBe(true)
  })

  it('原版 zhNegated 口径不变（对拍基线不动）', () => {
    expect(zhNegated('不能跑测试')).toBe(false)
  })
})

describe('时间归一化', () => {
  it('绝对日期只产出最精确的那一项', () => {
    expect([...zhTemporalTerms('2026年3月5日')]).toEqual(['2026-03-05'])
    expect([...zhTemporalTerms('2026-03-05')]).toEqual(['2026-03-05'])
    expect([...zhTemporalTerms('2026年')]).toEqual(['2026'])
  })

  it('缺年份的月日保留两位', () => {
    expect([...zhTemporalTerms('3月5日')]).toEqual(['03-05'])
  })

  it('相对周与时段', () => {
    expect([...zhTemporalTerms('上周三')]).toEqual(['上周三'])
    expect(new Set(zhTemporalTerms('昨天下午3点'))).toEqual(new Set(['昨天', '下午', '03:00']))
  })

  it('非法日期整段消费且不退回更粗的规则', () => {
    expect([...zhTemporalTerms('2026年2月30日')]).toEqual([])
    expect([...zhTemporalTerms('13月')]).toEqual([])
  })
})

describe('时间精度包含', () => {
  it('证据比断言更精确 → 覆盖', () => {
    expect(zhTemporalSubset(['03-05'], ['2026-03-05'])).toBe(true)
    expect(zhTemporalSubset(['上周'], ['上周三'])).toBe(true)
  })

  it('断言比证据更精确 → 不覆盖', () => {
    expect(zhTemporalSubset(['2026-03-05'], ['03-05'])).toBe(false)
    expect(zhTemporalSubset(['上周三'], ['上周'])).toBe(false)
  })

  it('相等与非同族', () => {
    expect(zhTemporalSubset(['昨天'], ['昨天', '下午'])).toBe(true)
    expect(zhTemporalSubset(['昨天'], ['今天'])).toBe(false)
  })
})

describe('更正 / 指代 / 推测', () => {
  it('更正标记', () => {
    expect(zhCorrected('不是，我说错了')).toBe(true)
    expect(zhCorrected('改成 A 方案')).toBe(true)
    expect(zhCorrected('好的，就这样')).toBe(false)
  })

  it('指代标记', () => {
    expect(zhAnaphor('上次说到的那份')).toBe(true)
    expect(zhAnaphor('这份文件')).toBe(false)
  })

  it('推测标记', () => {
    expect(zhHedge('可能是缓存问题')).toBe(true)
    expect(zhHedge('大概率是')).toBe(true)
    expect(zhHedge('一定是')).toBe(false)
  })
})

describe('CJK 判定', () => {
  it('hasCjk 与 cjkRatio', () => {
    expect(hasCjk('abc')).toBe(false)
    expect(hasCjk('你好')).toBe(true)
    expect(cjkRatio('中文abc')).toBeCloseTo(0.4, 5)
    expect(cjkRatio('   ')).toBe(0)
  })
})

describe('证据来源计数', () => {
  it('同一文件的两次观察只算一个独立来源', () => {
    const a = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!
    const b = makeEvidenceRef('file', 'D:/x/a.ts', 'v2')!
    expect(independentSourceCountOf([a, b])).toBe(1)
  })
})
