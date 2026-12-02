# consensus parity fixture（等价性门禁）

这是「会议共识状态 / 交接单」改造的**验收基线**，不是实现。未来的 consensus builder 必须先通过这里，
才能替换现有 facts 层。

## 数据来源（不可手改）

- 源：`D:\new_test\team\.dsh-im\state.json` · 群「淇淇、敏敏」（`t_1cb0f03c-3f79-4fde-a5d3-15a76441066d`）
- 快照：65 条消息 / 78 条 facts（全部 `source: extractor`）
- 生成：`D:\new_test\pojia\analysis\consensus-gate\build-fixture.mjs`（工作区脚本，非仓库代码）

## 已评审的期望结果

| 项 | 期望 |
|---|---|
| 三栏映射 | A 用户指令 25 簇（39 条）/ B 群共识 20 簇（23 条）/ C 任务 3 簇（8 条）/ D 归档 1 簇（8 条） |
| 派生 | C4（由 #26 拆出：淇淇给漏洞文件与行号） |
| 减少 | 29 = 重复合并 22 + 能力自述并档 7（8 条并成 1 条归档） |
| 用户条目 | 47 条零丢失（A39 + C8） |
| 角色条目 | 31 条 → B23 + D8（D 归档；分工由 A23 + B3 兜住） |
| 交接单 | 6 段、752 字（≤900）、每个引用可对照 fact eventSeq、零 prompt 回声 |

## 门禁接口

`parity.ts` 导出三个纯校验函数，全部返回错误列表（空数组 = 通过）：

- `validateClusters(actual, fixture)`：覆盖完整（78 条各一次）、无未知/重复、簇签名逐一匹配、
  lane 数量、合并/归档条数、legacy 来源错栏（用户→A/C、角色→B/D）。
- `validateHandoff(markdown, fixture)`：6 段齐全且不重复、≤900 字、引用只允许本 fixture 的
  fact eventSeq、关键事实存在、禁止 prompt 回声标记。
- `validateProvenance(entries, fixture, { allowLegacyNull })`：`sourceMessageId` 必须在
  `messages` 里存在；**新输出必须 `allowLegacyNull: false`**。

`consensus-parity.test.ts`（16 例）同时验证：期望结果自洽通过 + 8 类负例被拦截
（丢失/错栏/错误合并/重复分配/伪造派生/回声/假引用/超长/缺段/空输出）。

## builder（`src/core/consensus.ts`）

- `buildConsensusState(facts, draft, { mode, knownMessageIds })` → `{ ok, errors, state }`
  - 强校验：覆盖完整、无重复/未知、来源错栏、能力/环境自述必须进 D、prompt 回声、
    簇正文 ≤160 字、派生来源与子集、new 模式 `sourceMessageId` 必填且真实存在；
  - 物化：每簇 refs、status（D = archived）、lane 计数、归档/合并条数、
    `version = consensus-v1:<内容 hash>`（同输入幂等）、provenance 缺口清单。
- `renderConsensusPrompt(state, { charBudget })`：注入顺序 A → C → B，**D 永不注入**；
  超预算整行丢弃并显式写 `（另有 N 条见任务板/交接单）`，不静默截断。
- curator（`src/core/curator.ts`）：`buildCuratorPrompt` 把 facts 交给模型整理成聚类草稿；
  `parseCuratorOutput` 做形状校验（lane/key/重复 factId/正文长度），语义强校验仍由 builder 完成。

已实现测试：`test/consensus.test.ts`（20）+ `test/consensus-builder-parity.test.ts`（2，用本
fixture 物化后用 `parity.ts` 独立复验）。

## legacy 限制（必须知道）

78 条 facts 里只有 22 条能用文本匹配回指到原消息（fact 文本是模型改写的，不能作为可靠 ref）。
**其余 56 条没有 `sourceMessageId`**——这不是门禁放宽，而是旧数据的已知缺口：
新管线写 fact 时必须同时记录 `sourceMessageId`，并用 `allowLegacyNull: false` 校验。
任何让实现“通过”的方式都不允许靠改这里的期望值；期望变更必须显式提交并写明原因。
