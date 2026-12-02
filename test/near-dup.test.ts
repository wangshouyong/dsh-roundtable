import { describe, expect, it } from 'vitest'
import { markNearDuplicates, nearDuplicateGroups, overlapCoefficient } from '../src/core/near-dup.ts'

describe('重叠系数', () => {
  it('包含关系给 1.0（压缩版也算同一句）', () => {
    expect(overlapCoefficient('每人提一个工作流，随便一个就行', '每人提一个工作流')).toBeCloseTo(1, 5)
  })

  it('完全不同的句子接近 0', () => {
    expect(overlapCoefficient('每人提一个工作流', '明天下午三点开会')).toBeLessThan(0.2)
  })

  it('空串返回 0', () => {
    expect(overlapCoefficient('', '任意')).toBe(0)
  })
})

describe('近重复分组', () => {
  const facts = [
    { factId: 'f1', kind: 'todo', text: '每人提一个工作流，随便一个就行' },
    { factId: 'f2', kind: 'todo', text: '每人提一个工作流' },
    { factId: 'f3', kind: 'todo', text: '明天下午三点开会' },
    { factId: 'f4', kind: 'decision', text: '每人提一个工作流' },
  ]

  it('同一指令的两种写法被标成重复，只留第一条', () => {
    const map = markNearDuplicates(facts)
    expect(map.get('f2')).toBe('f1')
    expect(map.has('f1')).toBe(false)
    expect(map.has('f3')).toBe(false)
  })

  it('不同 kind 不合并', () => {
    const map = markNearDuplicates(facts)
    expect(map.has('f4')).toBe(false)
  })

  it('分组结果包含首条与重复条', () => {
    const groups = nearDuplicateGroups(facts)
    expect(groups).toContainEqual(['f1', 'f2'])
  })

  it('标点与空白差异不影响判定', () => {
    const map = markNearDuplicates([
      { factId: 'a', kind: 'todo', text: '每人提一个工作流。' },
      { factId: 'b', kind: 'todo', text: '每人 提一个工作流' },
    ])
    expect(map.get('b')).toBe('a')
  })

  it('太短的句子不参与判定（避免误并）', () => {
    const map = markNearDuplicates([
      { factId: 'a', kind: 'todo', text: '跑测试' },
      { factId: 'b', kind: 'todo', text: '跑测试' },
    ])
    expect(map.size).toBe(0)
  })
})
