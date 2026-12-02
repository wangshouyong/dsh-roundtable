/**
 * 同源回声检测：两个不同的人引用同一份材料，却像两条独立依据一样互相印证。
 *
 * 这是多 Agent 讨论里最隐蔽的一种"假共识"——不是谁说服了谁，而是大家读了同一份东西。
 * 单看每条结论都"有证据"，只有把来源并起来看才发现：独立来源数还是 1。
 *
 * 判定是纯结构比较，不调模型：
 *   1. 只比 lane A/B/C 的簇（D 是能力自述，本来就不当依据）；
 *   2. 按 sourceKey 分组；
 *   3. 只有**不同发言人**引用同一 sourceKey 才算回声——同一个人反复引用同一份材料是正常的。
 */

export interface EchoClusterLike {
  key: string
  lane: string
  text: string
  /** 本簇来源事实的发言人（去重）。 */
  owners?: readonly string[]
  evidenceRefs?: readonly { sourceKey: string; ref: string }[]
}

export interface SharedSource {
  sourceKey: string
  /** 人类可读的定位串（文件路径 / URL / 命令）。 */
  ref: string
  /** 引用了这份材料的簇 key。 */
  clusters: string[]
  /** 涉及的发言人。 */
  owners: string[]
}

/** 找出被"不同发言人"共同引用的材料。 */
export function detectSharedSources(clusters: readonly EchoClusterLike[]): SharedSource[] {
  const groups = new Map<string, { ref: string; clusters: string[]; owners: Set<string> }>()

  for (const cluster of clusters) {
    if (cluster.lane === 'D') continue
    for (const evidence of cluster.evidenceRefs ?? []) {
      const entry = groups.get(evidence.sourceKey) ?? { ref: evidence.ref, clusters: [], owners: new Set<string>() }
      if (!entry.clusters.includes(cluster.key)) entry.clusters.push(cluster.key)
      for (const owner of cluster.owners ?? []) entry.owners.add(owner)
      groups.set(evidence.sourceKey, entry)
    }
  }

  const shared: SharedSource[] = []
  for (const [sourceKey, entry] of groups) {
    // 至少两个发言人，且至少两个簇：同一簇内部复用不算回声。
    if (entry.owners.size < 2 || entry.clusters.length < 2) continue
    shared.push({ sourceKey, ref: entry.ref, clusters: entry.clusters, owners: [...entry.owners] })
  }
  return shared
}

/** 某条结论是否参与同源回声（给面板标徽标用）。 */
export function echoClusterKeys(shared: readonly SharedSource[]): Set<string> {
  const keys = new Set<string>()
  for (const item of shared) for (const key of item.clusters) keys.add(key)
  return keys
}
