/**
 * 证据引用（evidenceRef）：把"这条结论的依据是哪份材料"变成可计算字段。
 *
 * 为什么单独成模块：
 * - 指纹必须由**工具调用/产物**解析得到，不能由 Agent 自述——否则"独立性校验"就变成"谁会编引用"；
 * - 同一份来源被引用 N 次只能算 1 个独立来源（要的是有效样本量，不是票数）；
 * - 写文件、生图、读自己的记忆都不是外部依据，不算证据。
 *
 * 两个身份，别混：
 * - `sourceKey`      = 来源身份（路径 / URL / 命令 / query）。判断"是不是同一份来源"用它。
 * - `observationKey` = 观察身份（来源 + 内容摘要）。文件改过内容 → observationKey 变、sourceKey 不变：
 *   这样"同一份材料的不同版本"既能被识别为同源（不虚增独立来源数），又能被发现已变更（防陈旧引用）。
 *
 * 纯函数、无 IO，core / client / host 都能用。
 */
import { stableHash } from './receipt.ts'

export const EVIDENCE_VERSION = 'evidence-v1'

export type EvidenceKind = 'file' | 'url' | 'command' | 'retrieval'

export interface EvidenceRef {
  kind: EvidenceKind
  /** 归一化后的定位串：文件路径 / URL / 命令 / 检索 query。 */
  ref: string
  /** 来源身份：同一份材料永远同一个值。 */
  sourceKey: string
  /** 观察身份：来源 + 内容摘要；没有内容摘要时退化为只按来源算。 */
  observationKey: string
  /** 内容稳定摘要（文件内容 hash / 页面抓取 hash / 命令退出码）；缺失表示"只看得到路径"。 */
  contentHash?: string
}

/**
 * 工具名 → 证据类型。没列出的工具不产生证据：
 * - write_file 是产出，不是依据；
 * - memory_search / memory_expand 引的是自己的记忆，算"同源回声"，不能当独立证据；
 * - magpie 生图同理。
 *
 * **list_dir / search_files 也不产生证据**：它们是导航，不是材料。
 * 实测里三个人各 `list_dir("")` 一次、`search_files("evidence")` 一次，
 * 就凭空多出两个"独立来源"——一个是工作区目录本身，一个是搜索词。
 * 只有真正读到内容（read_file / 抓页面 / 跑命令）才算依据。
 */
const TOOL_EVIDENCE: Record<string, EvidenceKind> = {
  read_file: 'file',
  run_check: 'command',
  bcdp_navigate: 'url',
}

/** 归一化：Windows 路径大小写/分隔符不敏感；URL 去掉锚点；命令与 query 折叠空白。 */
export function normalizeEvidenceRef(kind: EvidenceKind, raw: string): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  if (kind === 'file') {
    return text
      .replace(/\\/g, '/')
      .replace(/\/{2,}/g, '/')
      .replace(/^\.\//, '')
      .replace(/\/+$/, '')
      .toLowerCase()
  }
  if (kind === 'url') {
    return text.replace(/#.*$/, '').replace(/\/+$/, '')
  }
  return text.replace(/\s+/g, ' ')
}

function hashOf(body: string): string {
  return stableHash(body).split(':').at(-1) ?? '0'
}

/** 来源身份：只由 kind + 归一化 ref 决定。 */
export function sourceKeyOf(kind: EvidenceKind, ref: string): string {
  return `${kind}:${hashOf(`${EVIDENCE_VERSION}|src|${kind}|${ref}`)}`
}

/** 观察身份：来源 + 内容摘要。内容为空时与来源一一对应（等价于"只看到路径"）。 */
export function observationKeyOf(kind: EvidenceKind, ref: string, contentHash?: string): string {
  return `${kind}:${hashOf(`${EVIDENCE_VERSION}|obs|${kind}|${ref}|${contentHash ?? ''}`)}`
}

/**
 * 相对路径 → 绝对路径（带 root 时才做）。
 *
 * 为什么需要：模型有时传 `src/core/a.ts`、有时传 `D:/proj/src/core/a.ts`。
 * 不归一的话，同一份文件会被算成两个来源——独立来源数直接失真，而这正是我们最在意的指标。
 */
export function resolveEvidencePath(raw: string, root?: string): string {
  if (!root) return raw
  const path = raw.replace(/\\/g, '/')
  if (/^[a-zA-Z]:\//.test(path) || path.startsWith('/')) return path
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
  return `${base}/${path.replace(/^\.\//, '')}`
}

export function makeEvidenceRef(
  kind: EvidenceKind,
  raw: string,
  contentHash?: string,
  root?: string,
): EvidenceRef | undefined {
  const resolved = kind === 'file' ? resolveEvidencePath(raw, root) : raw
  const ref = normalizeEvidenceRef(kind, resolved)
  if (!ref) return undefined
  return {
    kind,
    ref,
    sourceKey: sourceKeyOf(kind, ref),
    observationKey: observationKeyOf(kind, ref, contentHash),
    ...(contentHash ? { contentHash } : {}),
  }
}

function pickString(args: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

/**
 * 从一次工具调用解析证据。
 *
 * - `ok === false` 的调用不产生证据：失败的工具没有产出任何材料；
 * - `contentHash` 由调用方在**执行点**算好传入（文件内容 hash / 页面抓取 hash / 命令退出码）；
 * - args 允许传对象或 JSON 字符串。**不要**拿 trace 的截断预览来调这个函数，
 *   否则指纹建立在被截断的路径上，等于假证据。
 */
export function evidenceFromToolCall(
  name: string,
  args: string | Record<string, unknown> | undefined,
  options: { ok?: boolean; contentHash?: string; root?: string; result?: string } = {},
): EvidenceRef[] {
  if (options.ok === false) return []
  // 工具成功返回但什么都没拿到（ENOENT / 空目录 / 无命中）→ 不算证据。
  if (looksLikeNoMaterial(options.result)) return []
  const kind = TOOL_EVIDENCE[name]
  if (!kind) return []
  let parsed: Record<string, unknown>
  if (typeof args === 'string') {
    try {
      const data: unknown = JSON.parse(args)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return []
      parsed = data as Record<string, unknown>
    } catch {
      return []
    }
  } else if (args && typeof args === 'object' && !Array.isArray(args)) {
    parsed = args
  } else {
    return []
  }

  if (kind === 'file') {
    const path = pickString(parsed, ['path', 'file_path', 'filePath', 'dir', 'directory'])
    const ref = makeEvidenceRef('file', path, options.contentHash, options.root)
    return ref ? [ref] : []
  }
  if (kind === 'url') {
    const url = pickString(parsed, ['url', 'uri'])
    const ref = makeEvidenceRef('url', url, options.contentHash)
    return ref ? [ref] : []
  }
  if (kind === 'command') {
    const command = pickString(parsed, ['command', 'cmd', 'script'])
    const ref = makeEvidenceRef('command', command, options.contentHash)
    return ref ? [ref] : []
  }
  // retrieval：query 是主键，作用域只是修饰，避免同一个 query 在不同目录被算成两个来源。
  const query = pickString(parsed, ['query', 'pattern', 'q'])
  const scope = pickString(parsed, ['path', 'scope', 'dir'])
  const ref = makeEvidenceRef('retrieval', scope ? `${query}@${scope}` : query, options.contentHash)
  return ref ? [ref] : []
}

/** 按观察身份去重（同一版本被引用多次只留一条），保序。 */
export function dedupeEvidence(refs: readonly EvidenceRef[]): EvidenceRef[] {
  const seen = new Set<string>()
  const out: EvidenceRef[] = []
  for (const ref of refs) {
    if (seen.has(ref.observationKey)) continue
    seen.add(ref.observationKey)
    out.push(ref)
  }
  return out
}

/** 独立来源数：按 sourceKey 去重。同源复述、同文件换版本都不会让这个数字变大。 */
export function independentSourceCount(refs: readonly EvidenceRef[]): number {
  return new Set(refs.map((ref) => ref.sourceKey)).size
}

/** 是否同一份来源（不看版本）。 */
export function isSameSource(left: EvidenceRef, right: EvidenceRef): boolean {
  return left.sourceKey === right.sourceKey
}

/** 是否同一次观察（来源 + 内容）。 */
export function isSameObservation(left: EvidenceRef, right: EvidenceRef): boolean {
  return left.observationKey === right.observationKey
}

/**
 * 同一来源是否换过版本：返回变过版本的 sourceKey。
 * 用来做"引用的是旧版本"检查（防拿陈旧证据当现状）。
 */
export function changedSources(refs: readonly EvidenceRef[]): string[] {
  const versions = new Map<string, Set<string>>()
  for (const ref of refs) {
    const set = versions.get(ref.sourceKey) ?? new Set<string>()
    set.add(ref.observationKey)
    versions.set(ref.sourceKey, set)
  }
  return [...versions.entries()].filter(([, set]) => set.size > 1).map(([key]) => key)
}

/**
 * 工具返回里"什么都没拿到"的信号。
 *
 * 实测发现：读一个不存在的文件、列一个空目录、搜一个没命中的词，工具都正常返回（ok=true），
 * 但那是**失败的尝试**，不是证据。把它们算进去，独立来源数会被垃圾填满。
 *
 * 但判定必须只看开头：第一版用"全文含 ENOENT"来判断，结果读到的文件只要正文里提到
 * ENOENT（我们自己的 probe-notes.ts 就写了这个词），整份材料就被误判成"没拿到"，
 * 三个角色读了文件却一个来源都没算上。
 * 错误信息都是**整段**或以错误码开头；正常内容不会长这样。
 */
const NO_MATERIAL_EXACT = /^(\(空目录\)|空目录|没有命中|未找到|no hits?|no results?|empty directory)$/i
const NO_MATERIAL_PREFIX = /^\s*(ENOENT|EACCES|EPERM|ENOTDIR|EISDIR|Error:|错误[:：]|拒绝访问|没有授予|不能使用)/

export function looksLikeNoMaterial(result: string | undefined): boolean {
  if (result === undefined) return false
  const text = result.trim()
  if (!text) return true
  return NO_MATERIAL_EXACT.test(text) || NO_MATERIAL_PREFIX.test(text)
}

/** 合并多组证据（比如一轮里多个工具调用）。 */
export function mergeEvidence(...lists: readonly (readonly EvidenceRef[])[]): EvidenceRef[] {
  return dedupeEvidence(lists.flat())
}

export interface EvidenceFreshness {
  /** 内容仍然一致：这条依据还成立。 */
  fresh: EvidenceRef[]
  /** 内容变了：结论可能建立在旧版本上（证据过期）。 */
  stale: EvidenceRef[]
  /** 读不到当前内容（文件没了/无权限/没记 hash）：不能确认，不等于过期。 */
  unknown: EvidenceRef[]
}

/**
 * 证据新鲜度复核：**独立于产生证据的那个 Agent**，只重算内容摘要。
 *
 * `currentHashes` 的键是 sourceKey，值是当前内容摘要；用 `undefined` 表示"读不到"。
 * 三种结果严格分开：读不到 ≠ 变了。把 unknown 当成 stale 会把"删了文件"和"改了文件"
 * 混成一件事，前者可能只是清理，后者才是结论失效。
 */
export function verifyEvidenceFreshness(
  refs: readonly EvidenceRef[],
  currentHashes: ReadonlyMap<string, string | undefined>,
): EvidenceFreshness {
  const fresh: EvidenceRef[] = []
  const stale: EvidenceRef[] = []
  const unknown: EvidenceRef[] = []
  for (const ref of refs) {
    if (!ref.contentHash) {
      unknown.push(ref)
      continue
    }
    if (!currentHashes.has(ref.sourceKey)) {
      unknown.push(ref)
      continue
    }
    const current = currentHashes.get(ref.sourceKey)
    if (current === undefined) unknown.push(ref)
    else if (current === ref.contentHash) fresh.push(ref)
    else stale.push(ref)
  }
  return { fresh, stale, unknown }
}
