# RabbitMQ · 一份文档如何交给两个索引服务

做 [RAG 检索](../../agent-development/03-rag-milvus.md) 时，我一直在关心文档怎么切、向量怎么查。换到上传页看，用户先碰到的却是另一个问题。PDF 已经传完了，为什么搜索框还查不到里面的内容？

一份文件可能要经过解析、分片、向量化，还要写入 [Elasticsearch](../../agent-development/16-es-fulltext.md)。如果把所有工作塞进一次 HTTP 请求，最慢的一步决定等待时间。请求超时后，客户端也很难知道该重传，还是再等一会儿。

这次用 [examples/rabbitmq-test](https://github.com/Fridolph/AI-Journey-Fighting/tree/main/examples/rabbitmq-test) 练两件事。先看一个任务怎样交接，再让一条解析完成的消息分别送到两条队列。示例用延时和日志模拟业务，最后一节再讨论真正上线时需要的保障。

## 第一轮 · 观察任务从等待到确认

准备一个隔离的 RabbitMQ 学习环境。示例目录里有 Compose 文件，AMQP 客户端通常连 5672，启用管理插件后可在 15672 看队列。先核对本机可用端口、账号和虚拟主机，避免把实验消息发到业务队列。

```bash
cd examples/rabbitmq-test
pnpm install --frozen-lockfile

# 终端 A
node rmq-demo.mjs consume

# 终端 B 也进入同一目录，分两次执行
node rmq-demo.mjs send
node rmq-demo.mjs send
```

::: tip 两套脚本的连接方式
根目录的 `rmq-demo.mjs` 直接使用脚本里的本地连接地址。`package.json` 的 `demo:send` 指向另一条不存在的路径，所以上面直接用 Node。后面的 `src/` 系列通过 `src/config.js` 读取进程环境中的 `RABBITMQ_URL`，也有默认值。只修改 `.env` 文件未必会被这些进程加载，两个终端要连到同一个虚拟主机。
:::

打开 `learn.document.tasks.2`。如果第二条在第一条的五秒模拟处理期间到达，单个消费者下可以尝试捕捉这三个瞬间。管理台刷新有间隔，错过中间状态时可对照消费日志。

| 时刻 | Ready | Unacked | 我怎么读 |
| --- | ---: | ---: | --- |
| 第一条正在处理，第二条已入队 | 1 | 1 | 一条待投递，一条等确认 |
| 第一条已确认，第二条开始处理 | 0 | 1 | 队列没有待投递的消息，工作仍在进行 |
| 两条都已确认 | 0 | 0 | 本轮交接结束 |

`prefetch(1)` 限制这个消费者同时持有的未确认消息数。`noAck: false` 要求手动确认，处理完成才执行 `channel.ack(message)`。如果在五秒内结束消费者进程，等 Broker 检测到连接关闭，再启动消费者，观察同一个 `taskId` 是否重新出现。请在独立实验队列进行，避免其他消费者提前接走这条消息。

还有一种失败路径。代码进入 `catch` 后执行 `nack(message, false, false)`，最后一个参数表示不重新入队。没有配置死信交换机时，这条消息会被丢弃。主动拒绝和进程意外退出会产生不同结果。

## 消息怎么知道自己该去哪儿

`Connection` 通常是一条复用的 TCP 连接，`Channel` 是在连接上操作的逻辑通道。发送、声明队列、建立绑定、确认消息都通过通道进行。再看消息经过的对象。

```text
生产者 --发布消息--> Exchange 交换机
                       ├─ 绑定规则 A → Queue A → 消费者 A1 或 A2
                       └─ 绑定规则 B → Queue B → 消费者 B
```

交换机按绑定规则选择目标队列，队列保存等待处理的消息。刚才的 `sendToQueue` 看起来省掉了交换机，其实使用了默认交换机，路由键就是队列名。

**我最初容易混淆的地方是把消费者数量当作副本数量。** 假如向量服务和全文检索服务共同消费一个队列，一次正常投递只会交给其中一个。要让同一份解析结果分别进入两套索引，就应该给两个下游各建一个队列。向量化太慢时，再给向量队列增加同类消费者分摊工作。

## 第二轮 · 用同一条消息验证广播

进入 `examples/rabbitmq-test`，分别开三个终端。等前两个都打印监听信息，再启动生产者，保证本轮发布前绑定已经建立。

```bash
pnpm fanout:consumer:vector
pnpm fanout:consumer:es
pnpm fanout:producer
```

`src/fanout/producer.js` 发布带有 `docId`、`markdown` 和 `source` 的消息。交换机 `doc.parse.fanout` 忽略 routing key，分别投递到 `doc.vectorize` 和 `doc.elasticsearch`。在两个终端里找同一个文档 ID。两个消费者只打印模拟处理结果，没有连接向量库或 ES。

再开一个向量消费者，连续发几份文档。预测每个 ID 会在哪些终端出现，再核对日志。正常情况下，ES 会收到每份文档，两个向量消费者合起来也会收到每份文档。分摊比例取决于消费者状态，不必刚好各一半。

## 第三轮 · 改变路由条件

这次先固定生产者，只换消费者的绑定条件。每行仍然要先启动消费者，再在另一个终端运行生产者。下面按空队列、无其他消费者、只发布一批计算。

| 交换机 | 消费者命令 | 生产者命令 | 预期收到 |
| --- | --- | --- | --- |
| Direct | `node src/direct/consumer.js info` | `node src/direct/producer.js` | 3 条里的 1 条 |
| Topic | `node src/topic/consumer.js 'doc.*.parsed'` | `node src/topic/producer.js` | 4 条里的 2 条 |
| Headers | `node src/headers/consumer.js all pdf high` | `node src/headers/producer.js` | 3 条里的 1 条 |
| Headers | `node src/headers/consumer.js any pdf high` | 同上 | 3 条全部 |

### Direct · 具体要哪个级别

生产者发 `info`、`warning`、`error`，只有完全相等的 key 才能匹配。这里特意写出 `info`，因为消费脚本省略参数时实际使用 `direct.info`，与生产者发出的三个值都对不上。如果日志里有「已发送」却一直收不到，先检查绑定键。

### Topic · 订阅哪一类事件

`*` 恰好匹配一段，`#` 匹配零段或多段。引号可以防止 shell 提前展开通配符。

| 生产者的 routing key | `doc.*.parsed` | `doc.pdf.#` | `#.failed` |
| --- | --- | --- | --- |
| `doc.pdf.parsed` | ✓ | ✓ | — |
| `doc.docx.parsed` | ✓ | — | — |
| `doc.pptx.failed` | — | — | ✓ |
| `doc.pdf.failed` | — | ✓ | ✓ |

有个很好的自测题。如果加一条 `doc.pdf.ocr.parsed`，第一列会漏掉它，第二列仍能匹配。实验脚本会把绑定键里的点号和通配符都替换为下划线来生成队列名。两个模式如果得到同名队列，旧绑定可能影响观察结果，排查时把队列名和 Bindings 一起看。

### Headers · 同时关心格式和优先级

生产者发出高优先级 PDF、低优先级 PDF、高优先级 DOCX。前三种路由实验看交换机类型和 routing key，这里要看消息头里的 `format`、`priority` 以及绑定参数 `x-match`。`all` 要求两项同时成立，`any` 命中任意一项就算通过。只往 JSON 正文加 `priority` 不会改变 Headers 的匹配结果。

## 收到一条确认，可以放心到哪一步

| 关心的事 | 能观察什么 | 容易漏掉的情况 |
| --- | --- | --- |
| Broker 是否接受发布 | Confirm Channel 的回调或 `waitForConfirms()` | 没有匹配队列的消息也可能被确认。需要检测无法路由时，配合 `mandatory` 和 `return` 事件 |
| 重启后能否恢复 | 持久化队列、交换机定义，消息标记 `persistent` | 可靠性还受队列类型、复制策略和故障范围影响 |
| 业务是否做完 | 消费者在业务结果可靠保存后 ACK | 写入成功到 ACK 之间仍可能断线，随后重复投递 |

只有根目录任务脚本使用发布确认。四组交换机示例用普通 Channel，发布后延时关连接。`publish()` 的布尔返回值用于控制客户端写入背压，延时等待也无法替代 Broker 的确认。

## 推演 · 如果 PDF 要进入真实知识库

下面是从示例继续做业务设计时，我会补上的部分。现有脚本没有实现这些接口或存储。

1. **先保留任务。** 服务端在同一数据库事务写任务和待发布事件（Transactional Outbox），提交后返回 `202 Accepted` 和 `taskId`。后台负责发布与补发。这样即使刚提交就重启，也找得到尚未发送的事件。
2. **分别记录进度。** 同一个文档版本分别记录向量和全文索引状态。前端查询任务状态时，能区分「解析中」「仅全文可查」和「两路都已完成」。哪些状态允许用户搜索，由产品要求决定。
3. **把重复投递当作正常情况。** 同一次事件补发时保留 `eventId`。按下游分别去重，用文档 ID、版本和分片号生成稳定的索引 ID。只有写入成功才标记完成，防止旧版本晚到覆盖新版本。脚本每次执行 `send` 都生成新的 UUID，连跑两次是在创建两个任务。
4. **为失败安排出口。** 限流或短暂超时可以退避重试，格式不支持就记录明确原因。超过次数后转入失败处理流程。死信交换机需要提前配置，还要有人检查、修复和重放。

我会用一道故障题收尾。**如果向量写入成功，进程却在 ACK 前退出，重投后会多出一批分片吗？** 看队列长度答不出来。要查重投使用的事件 ID、下游写入的主键和当前生效的文档版本。

继续阅读 [RabbitMQ 的确认机制](https://www.rabbitmq.com/docs/confirms) 和[项目实战里的故障推演](../../projects/)。
