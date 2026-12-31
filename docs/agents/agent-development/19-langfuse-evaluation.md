# 19 · 用 Langfuse 追踪和评测 Deep Agent

我给 Agent 出了一道题。

> 查一下 Shanghai 和 Tokyo 的天气，再用计算器把两地气温数字相加（31+28），最后总结。

它只要答出 59，我就能宣布工具调用成功吗？重新读一遍题目，我发现自己把两个操作数都告诉它了。模型可以跳过天气工具，甚至跳过计算器，照样给出正确的数字。

这也是我学完 [Agent 循环](./10-langgraph-prebuilt-agent.md) 后想补的一课。看输出可以检查结果，打开执行记录可以核对过程。等到改了提示词或换了模型，还得有一组固定任务，才能知道这次改动影响了哪些场景。

## 先认识这个小实验

[examples/langfuse-test](https://github.com/Fridolph/AI-Journey-Fighting/tree/main/examples/langfuse-test) 里，单次调试和批量评测共用 `src/agent.mjs` 创建的 Deep Agent。系统提示要求查天气用 `get_weather`，加法用 `calculate`，以简体中文回答。

| 工具 | 输入 | 实现 |
| --- | --- | --- |
| `get_weather` | 英文城市名 | 去首尾空格并转小写，查固定数据。上海 31°C，东京 28°C，北京 33°C |
| `calculate` | 两个数字 `a`、`b` | 相加后返回字符串 |

天气固定下来，明天再跑的参考答案仍然成立。变化来自模型如何选择工具、组织输入和解释结果。这里的天气是模拟值，Agent 仍会调用配置的模型。

### 运行前的准备

需要一个可访问的 Langfuse 项目和模型服务。可以使用本地 Langfuse，示例目录内附 Compose 配置。先确认 Web 服务可用并在项目里取得对应的密钥对。按 `.env.example` 准备本地 `.env`，核对 `LANGFUSE_BASE_URL`、项目公私钥、模型地址、API Key 和模型名。凭据只留在本地。

```bash
cd examples/langfuse-test
npm install
npm run demo
```

::: warning 这里的「离线评测」仍会访问服务
离线指用预先准备的样本评测，和线上用户请求分开。`demo` 和 `eval` 都可能产生模型费用，后者还会写入数据集和实验结果。先用模拟业务数据，避免把客户文件、凭据或私人对话送进追踪平台。只想理解打分规则，可以直接看下面的反例。
:::

## 第一步 · 在 Trace 里核对一次调用

我把 Trace 理解成一次任务的执行记录。里面的模型请求、工具执行等步骤可以各自形成观测记录，带有父子关系和耗时。OpenTelemetry（OTel）里，这样一段有起止时间的操作叫 Span。Session 还可以把多次相关的 Trace 归到一起。

```text
src/instrumentation.mjs   启动 NodeSDK，注册 LangfuseSpanProcessor
         ↓
src/index.mjs             创建 CallbackHandler，给这次任务加标签
         ↓
agent.invoke              模型决定调用哪些工具，读取返回值，继续推理
         ↓
extractReply              取最后一条消息的文本
         ↓
shutdownTracing           刷出待发送记录，关闭 SDK
```

下面是我读 `index.mjs` 时最关心的部分，省略了初始化和退出逻辑。

```js
const handler = new CallbackHandler({
  sessionId: 'deepagents-demo',
  userId: 'local-dev',
  tags: ['deepagents'],
})

const result = await agent.invoke(
  { messages: [{ role: 'user', content: QUERY }] },
  { callbacks: [handler], recursionLimit: 30 },
)
```

最先加载的 `instrumentation.mjs` 负责把追踪数据送出去。`callbacks` 让这次 Agent 执行中的 LangChain 事件进入追踪流程。`recursionLimit` 限制图的执行步数，防止循环一直跑下去。它和网络超时、费用上限是三种不同的限制。

命令行如果打印出 `last_trace_id` 对应的 ID，优先按它定位。否则在 Langfuse 的 Traces 按 `deepagents` 标签和执行时间查找。同一个 `sessionId` 可能包含多次实验，别把两轮工具调用拼到一起看。

我会按下面的顺序核对一条记录。

1. 两座城市是否都传给了 `get_weather`？两次查询顺序可以互换，重点是参数和各自的返回值。
2. `calculate` 收到的是数字 31 和 28 吗？它执行时天气结果是否已经返回？即使参数对了，原题依然允许模型直接照抄。
3. 工具返回了 59，最终回复有没有把总和写成某个城市的温度？如果界面没文字，再检查 `extractReply` 是否正确处理了最后一条消息的字符串或内容块数组。

看不到 Trace 时，我会先确认连接的是同一个项目，再看初始化顺序、回调和脚本退出时机。示例选择 `immediate`，并在结束时执行 `forceFlush()` 和 `sdk.shutdown()`。常驻服务还要考虑批量导出的开销。

### 顺着 Trace 看一眼自建服务

第一次打开 `docker-compose.yml`，我有点意外。只是想看一次工具调用，怎么会有这么多服务？带着「应用已经退出了，为什么网页上还没查到这次记录」这个问题，再看各自的职责就容易理解了。

| 组件 | 在这套部署里承担的工作 |
| --- | --- |
| Langfuse Web | 提供页面和 API，接收 SDK 上报的数据 |
| Redis 与 Worker | Redis 支持队列与缓存，Worker 消费后台任务，异步处理上报内容 |
| MinIO | 提供兼容 S3 的对象存储，保存批量事件文件、媒体等对象 |
| PostgreSQL | 保存项目、用户、配置等关系型业务数据 |
| ClickHouse | 存储和分析大量追踪与观测数据，支持按时间、标签等维度查询 |

可以把排查分成三段。**发送端**是否真的生成并导出了记录？**接收端**有没有收到、后台有没有积压或处理失败？**查询端**选对了项目和时间范围吗？`forceFlush()` 只负责客户端这一段。即使浏览器能打开 Web 页面，也要检查 Worker 是否健康。

这里还可以和 [RabbitMQ 实验](../fullstack/backend/rabbitmq.md) 对照。两边都有异步交接，Langfuse 这套配置使用 Redis 参与后台任务调度，无需另外接入 RabbitMQ。要进一步做监控，可以观察积压、处理延迟和错误率，再配置告警通知。当前 Compose 文件没有单独名为 `monitor` 的服务。

## 第二步 · 固定四道题，比较两次实验

```bash
# 仍在 examples/langfuse-test 目录
npm run eval
```

`src/evaluate.mjs` 先创建或复用 Dataset，默认名为 `deepagents-eval`，也可以用 `LANGFUSE_DATASET_NAME` 指定独立实验集。种子条目使用数据集名和用例 ID 组合出的稳定 ID。脚本会更新这四条记录，复用已有数据集时，先检查里面还有没有其他题。

| 用例 | 要练的能力 | 现有关键词规则 |
| --- | --- | --- |
| `weather-shanghai` | 查上海天气 | 31、上海、shanghai、闷热、多云，命中 1 项 |
| `weather-tokyo` | 查东京天气 | 28、东京、tokyo、晴，命中 1 项 |
| `calculate-sum` | 按要求只输出结果 | 包含 59 |
| `weather-then-sum` | 组合工具 | 两个温度、总和、两座城市的中英文名，合计命中 3 项 |

Dataset 保存题目和预期。Experiment 把一版实现跑在这组题上，每次执行留下一个 Run。这里的任务为每条样本创建 Agent，把用例 ID 写进追踪元数据，再把最终文本交给评分函数。

```js
// 摘出 runExperiment 的关键配置
const options = {
  task: runAgentTask,
  evaluators: [keywordHitEvaluator, nonEmptyEvaluator],
  runEvaluators: [averageKeywordHit],
  maxConcurrency: 1,
}
```

`maxConcurrency: 1` 让各题串行执行。结束时脚本刷新 Langfuse 客户端，再关闭追踪。进入 **Datasets → 对应数据集 → Runs**，先看两轮实际执行的用例数量，再看每一道题的输出、评分和关联 Trace。

## 第三步 · 给评分函数本身出四道题

`keyword_hit` 把输出转成小写后做子串匹配，命中的候选词数达到 `minHits` 就得 1 分。`non_empty` 去掉首尾空白后要求长度至少为 4。`avg_keyword_hit` 只计算可用的关键词分数的算术平均值，没有有效分数时返回 `null`。

我用四条手写文本单独运行了示例里的评分函数。这组数据特意包含错误答案，**下表只验证评分逻辑，无法代表模型质量**。

| 题目 | 手写回复 | keyword_hit | non_empty | 看得出什么 |
| --- | --- | ---: | ---: | --- |
| 上海 | 上海天气未知 | 1 | 1 | 重复城市名也能通过 |
| 东京 | 下雨了。 | 0 | 1 | 文字够长，天气却答错了 |
| 加法 | 59 | 1 | 0 | 严格按要求作答，反而被判过短 |
| 两城求和 | 31、28、上海 | 1 | 1 | 漏了总和，照样达到三个关键词 |

这轮 `avg_keyword_hit` 是 `(1 + 0 + 1 + 1) / 4 = 0.75`。如果把它写成「任务正确率 75%」，就高估了系统。即便一条 Trace 都没有，这两个只读最终文本的评分函数也能照常给分。

### 下一轮我会怎样改

先保留旧结果作为对照，再用独立用例去掉问题里的 `31+28`。把东京换成北京，预期总和随之变成 64。这样就能检查 Agent 会不会一直返回熟悉的 59。

加法题明确要求只返回数字，可以单独用严格规则。下面是给这道题设计的补充评分示意。

```js
function exactSum({ output }) {
  return { name: 'exact_sum', value: Number(String(output).trim() === '59') }
}
```

组合题还要检查过程。当前 `runAgentTask` 只返回最终文本，无法从中还原工具参数。小规模实验可以人工检查 Trace。要自动化，再把脱敏后的调用记录交给专门的评分函数，分别核对两个城市、加法参数和最终总和。对没有数据的城市，再加一道允许回答「暂无数据」的题。

比较两版提示词时，我会固定样本、模型和评分器，只改变提示词。若评分器也改了，先用同一批历史回答重新打分，免得把规则放宽当成模型进步。

## 对照 LangSmith · 先看两个实验各自拿到了什么

我原本想直接比较 LangSmith 和 Langfuse 哪个更适合 Agent。翻到仓库里的另一份 [LangSmith 评测脚本](https://github.com/Fridolph/AI-Journey-Fighting/blob/main/examples/langsmith-test/src/eval/run_eval.mjs)，才发现两次练习连交给评分器的数据都不同。

| 观察点 | 这次的 Langfuse 示例 | 仓库中的 LangSmith 示例 |
| --- | --- | --- |
| 被测任务 | Deep Agent 查天气、算加法 | RAG 回答业务问题 |
| 任务输出 | 最终回复文本 | `answer` 和检索到的 `context` |
| 评分方式 | 本地函数检查关键词和文本长度 | OpenEvals 调用评审模型，分别评价检索相关性、回答依据和有用性 |
| 复核时先看 | 工具选择、参数、返回结果 | 问题、召回片段与回答之间的关系 |

这些差异来自示例设计。把 `context` 丢掉后，换一个平台也很难评估「回答有没有材料支持」。有明确数值答案的题，普通函数就能判断。开放式回答可以让模型辅助评审，但要抽样人工复核，也要算上评审模型的调用费用。

选型时我会做一次小规模对照。挑同一批脱敏请求，先用现有 LangChain 回调或 SDK 接入，记录需要补多少业务字段。再看其他服务能否通过 OpenTelemetry 等方式串起同一条 Trace。Langfuse 这个示例同时用到了 OTel 和 LangChain 回调，应用仍要明确传递会话、用户和用例信息。LangSmith 也可以接入其他框架。

最后再算部署成本。托管服务能减少维护组件的工作，自建 Langfuse 则要承担计算、存储、备份、升级和故障恢复。即使追踪平台在自己的机器上，模型和评审接口仍可能把数据发往外部服务。团队要结合数据流、留存要求、调用规模和当前授权条款做决定。

## 带回 RAG 项目

我会从 [简历 RAG 的七次迭代](./04-resume-rag-iterations.md) 里挑一个反复出错的问题，额外保存预期证据所在段落。第一步看检索结果是否包含证据，第二步看最后送进模型的上下文是否还保留它，第三步看回答能否由该证据支持。

如果证据在检索阶段就丢了，先回去查切分和召回。若召回命中、上下文却没带上，就检查重排和截断。证据完整而回答仍出错，再回到提示词和生成环节。这样每次改动都有一个可以复查的起点。

延伸阅读 [Langfuse 评测文档](https://langfuse.com/docs/evaluation/overview) 与[项目实战](../projects/)。
