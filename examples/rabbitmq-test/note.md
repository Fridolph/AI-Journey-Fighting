# RabbitMQ：Agent中异步处理的标配方案

RAG流程里，pdf、docx、pptx等各类文档上传后会解析为md格式；
然后会分片存入向量数据库（如Milvus）会存入ES做全文检索。

那解析的接口做向量化、ES存储，需要同步等它们完成么？显然没必要，这俩可以异步来做。

后端一般是用消息队列MQ来做异步处理,如 RabbitMQ；

解析完文档得到md后，往MQ发一条消息，两个消费者收到消息后，分别做不同的处理。

RabbitMQ的架构是这样的：

Producer 和 Consumer 分别是生产者和消费者。

Conneciton 是客户端与RabbitMQ服务之间的TCP物理连接。我们不会每次手法消息都新建独立Connection，因为TCP连接创建开销较高；
所以在一条Connection内部划分多条逻辑通道，也就是Channel。
生产者和消费者都是绑定到具体的Channel来收发消息。

Queue队列，是真正存放消息的容器，消息最终存在队列中等待消费者处理。
整套承载消息接收、路由、转发的RabbitMQ服务实例，统称为Broker。

至于Exchange，这个是把消息放到不同队列里用的， 叫做交换机。

它负责把我们发的消息按照规则放入不同的Queue里；

Exchange 主要有4种：

- fanout 把消息放到这个交换机的所有queue
- direct 把消息放到交换机的指定key的队列
- topic 把消息放到交换机的指定key的队列，支持模糊匹配
- headers 把消息放到交换机的满足某些header的队列

---

# 先把业务架构补充完整

## 异步不等于 不等待任何东西

解析完成后，不必等待向量化和ES索引完成，但需要确保：

- 解析结果已经可靠保存
- 后续人物已经可靠登记
- 客户端能查询处理进度

推荐的业务流程：

用户上传文档
↓
保存原始文件到 OSS
↓
创建文档任务，返回documentId
↓
后台解析文档
↓
保存解析后的md
↓
记录“文档解析完成”事件
↓
RabbitMQ
    |___ 向量化队列 -> 分片、embedding、写入 Milvus
    |___ 全文索引队列 -> 写入 ElasticSearch


如果解析本身也慢，解析也应该异步化，而不只是解析后的两个步骤

### 接口可以这么设计

POST /documents

```json
{
    "documentId": "doc_001",
    "status": "UPLOAD"
}
```

使用 HTTP 202 Accepted 表示任务已接收，尚未完成。

前端再调用 GET /documents/doc_123/status，得到：

```json
{
  "documentId": "doc_123",
  "parse": "SUCCEEDED",
  "vectorIndex": "RUNNING",
  "fullTextIndex": "SUCCEEDED",
  "searchReady": false
}
```

状态最好按阶段分别记录，而不是只放一个笼统的 PROCESSING

## 重新理解 RabbitMQ 的几个核心概念

### 1. Connection 和 Channel

- Connection 客户端与 RabbitMQ 的网络连接，通常是 TCP，启用TLS时走加密连接
- Channel Connection上的逻辑通道
- 发布消息、声明队列、绑定队列、消费消息等操作，都通过Channel 完成

一般实践通常是：

一个Node.js进程
  |
少量长期服用的Connection
  |__ 发布 Channel
  |__ 向量化消费 Channel
  |__ ES 消费 Channel

注意：

- 不要每次发消息都创建 connection
- 不要让所有业务无限制地共享一个Channel
- 协议错误可能关闭整个Channel，影响该 Channel上的其他操作
- 消息必须在收到它的那个Channel 上 ACK

### 2. Exchange 不存放待处理任务

要准确地职责划分：

- Exchange 接收发布消息，按绑定规则路由
- Binding 定义Exchange到Queue的路由关系
- Queue 保存等待投递或确认的消息
- Consumer 接收并处理队列消息
- bindingKey 发布时Producer设置 routingKey；绑定时，Queue通过 bindingKey 绑定到Exchange

### 3. 同一队列里的多个消费者不是广播

这是非常重要的区别。

#### 错误设计

```
一个队列
   |__ 向量化消费者
   |__ ES消费者
```

这种情况下：两个消费者会竞争消。一个消费通常只交给其中一个消费者处理，不会保证两边都收到。


#### 正确设计

```
Exchange
    |__ vector.queue -> 向量化消费者
    |__ search.queue -> ES 消费者
```

两个独立队列才能让两个业务分别处理同一件事。而如果要扩容向量化：

vector.queue
        |___ 向量化 Worker 1
        |___ 向量化 Worker 2
        |___ 向量化 Worker 3

这时竞争消费者才是我们想要的。不同业务用不同队列；同一业务扩容用同一队列的多个消费者。

## 四种 Exchange 不只是记定义

### 1. Direct 精确分流

routingKey = document.parse -> 文档解析队列

routingKey = document.delete -> 文档删除队列

特点：

- 精确匹配
- 同一个 bindingKey 可以绑定多个队列
- 因此 Direct 也可能把一条消息路由到多个队列，不是只能一对一

这适合任务分类、明确路由的场景

### 2. Fanout 同一事件通知多个下游

document.parsed
        |_____ 向量索引
        |_____ 全文索引
        |_____ 审计记录
        |_____ 内容审核

Fanout 会忽略 Routing Key，向所有匹配其绑定拓扑的队列路由。

注意：它广播到队列，不是直接广播到所有消费者。

如果某个业务的队列尚未创建并绑定，之前发布的消息不会自动替它补存。

### 3. Topic 按事件模式订阅

Topic 不是任意“模糊匹配”，而是按点分割的词匹配：

- `*` 匹配恰好一个词
- `#` 匹配零个或多个词

例如：
document.parsed
document.deleted
document.index.vector.completed

订阅规则 document.* ，可以匹配 document.parsed，document.deleted；而 document.# 则可三条都匹配到。

企业事件总线常常更适合Topic，因为业务扩展后可以按事件类型选择订阅，而不是所有下游都接收所有事件。

### 4. Headers 按消息头匹配

例如根据：

format = pdf
department = finance

决定路由，可以配置完全满足全部条件或任一条件。
它不是 “检查Json消息体中的字段”，而是检查AMQP 消息头。
普通应用中通常没有 Direct、Topic、Fanout 常用。

## 企业级可靠性：要解决三个独立的问题

不是把用了 RabbitMQ 理解为 自然不会丢消息，而是分别考虑：

数据库 -> RabbitMQ
RabbitMQ 自身
RabbitMQ -> 消费者 -> 业务存储

### 1. 生产者确认：RabbitMQ 收到没有？

使用 Publisher Confirms

Producer 发布 -> RabbitMQ 处理发布 -> 返回确认

注意：

- channel.publish() 返回 `true`，**不是服务器确认**
- 它的返回值主要用于客户端写入缓冲区的背压判断
- 应使用 Confirm Channel 的回调或 `waitForConfirms()`

还有一个常见的误区：

> 收到发布确认，不等于有消费者处理成功，也不一定代表消息路由到了某个队列。

对于无法路由的消息，可以设置： `{ mandatory: true }` 并监听 `return` 事件；企业系统也可以配置 Alternate Exchange 集中接收无法路由的消息。

### 2. Broker 持久化：重启后还在吗？

常见组合：

- Exchange `durable: true`
- Queue `durable: true`
- Message `persistent: true`
- Publisher Confirms

但这些仍不能代替高可用部署。对于重要任务，可以考虑 Quorum Queue：

- 基于复制机制
- 更适合需要故障容错的重要队列
- 生产环境常见三节点部署，分布在不同故障域

单节点 Quorum Queue 适合学习，但没有多副本高可用能力。

### 3. 消费者确认：业务真的完成了吗？

手动确认：

```ts
// 正确示例：
// 收到消息 -> 完成业务写入 -> ACK
await handleMessage(message)
channel.ack(message)

// 错误示例：
channel.ack(message)
await handleMesssage(message)

// 顺序很重要，否则ACK后业务失败，RabbitMQ 认为任务完成，不会再正常重投
```

## 接收现实：消息可能重复，业务必须幂等

RabbitMQ 可靠消费通常按 `至少一次` 思路设计。

典型重复场景：

消费者写入 Milvus 成功
    ↓
还没ACK
    ↓
进程崩溃
    ↓
消息重新投递
    ↓
再次写入Milvus

所以，处理成功后ACK解决不了重复问题。可以按如下思路

### 1. 给消息设计稳定身份

建议消息结构：

```json
{
  "eventId": "evt_123",
  "eventType": "document.parsed",
  "schemaVersion": 1,
  "tenantId": "tenant_001",
  "documentId": "doc_123",
  "documentVersion": 3,
  "markdownUri": "oss://fys-prj/learn_ai/doc_123/v3.md",
  "occurredAt": "2026-12-30T08:00:00.000Z"
}
```

这里三个概念不同：

- eventId：同一次事件重发时保持不变。
- documentVersion：文档更新后的版本。
- schemaVersion：消息格式的版本。

### 2. 向量和ES都使用确定性 ID

例如每个分片： `tenant_001:doc_123:chunk_001`

重复处理时：

- ES使用同一个 `_id` 写入
- Milvus使用稳定主键，并根据实际设计执行 `upsert` 或版本化替换
- 不要每次重试都生成随机ID

但还要注意：幂等不等于防止旧版本覆盖新版本。

如果版本2比版本3晚处理完成，需要防止旧索引重新成为当前版本。可以使用：

- 版本检查
- 不可变版本索引 + 当前版本指针
- 数据库中的条件更新
- 下游存储支持的并发控制机制

### 3. 不要提前标记 “已经处理”

错误做法：

先写 Redis: eventId 已处理
    ↓
开始写Milvus
    ↓
发现失败
    ↓
重试发现已处理，直接跳过

这样会丢任务。正确设计应该区分：

- PROCESSING
- SUCCESSED
- FAILED

并处理租约过期，崩溃恢复和并发执行。

对于同一个数据库中的业务写入与去重记录，可以放在同一事务里；
**跨 PostgreSQL、Milvus、ES 的操作不能假装存在一个普通本地事务。**

## 重试、死信和失败恢复

### 1. 不要无限立即重入队

下面这种写法要谨慎：

`channel.nack(message, false, true)`

最后一个true 表示重新入队；如果错误一直存在，会形成：

消费 -> 失败 -> 立即重投 -> 消费 -> 失败 ... 的循环

把消费者、日志和下游服务直接打满。

### 2. 先区分错误类型

- ES 临时不可用、HTTP 429 或网络超时等情况：有限次数延迟重试
- embedding 临时限流：退避重试，控制并发
- 消息字段缺失：进入失败队列
- 文档格式不支持：标记业务失败，不盲目重试
- 模型配置错误，权限错误：告警并修复配置，避免热循环
- 重复事件，等待幂等处理后ACK

重试间隔可以采用：

- 第1次：10秒后
- 第2次：1分钟后
- 第3次：5分钟后
- 仍失败：进入人工处理队列

可以通过：

- TTL 重试队列 + Dead Letter Exchange
- 经评估的延迟消息插件
- 数据库任务调度器

来实现。

RabbitMQ 核心机制并不是通用定时任务平台。TTL重试队列也有过期与队头行为等细节，常见做法 使用固定延迟的多个重试队列。

### 3. 死信队列不是自动重试器

消息被拒绝且不重新入队、过期等情况下，可以转到 Dead Letter Exchange，再路由到死信队列。

但要注意以下：

- 需要提前配置
- 需要有人或程序处理
- 死信转发自身也要考虑可靠性

尤其要注意：默认死信转发不能一概视为可靠的”至少一次“。对于重要链路，可评估 Quorum Queue 支持的至少一次死信配置及其前提条件。

企业里经常区分：

Retry Queue 自动重试
Parking / Failed Queue: 终止自动重试，等待修复或人工重放

## 最容易遗漏的一步：数据库与MQ的双写问题

### 错误示例1：先更新数据库，再发MQ

数据库保存解析结果成功
   ↓
进程崩溃
   ↓
MQ消息没发送

文档永远不会建立索引

### 错误示例2：先发MQ，再更新数据库

MQ 发布成功
   ↓
数据库事务失败

消费者收到一个业务上不存在或尚未完成的事件

### 推荐 Transactional Outbox

在同一个数据库事务内：

保存文档解析状态 + 插入 outbox 事件
   ↓
一起提交

然后由独立发布器读取 Outbox：

未发布事件
   ↓
发布 RabbitMQ
   ↓
等待 Publisher Confirm，并确认不是不可路由消息
   ↓
标记已发布

简化表结构：

```sql
CREATE TABLE event_outbox (
    event_id UUID PRIMARY KEY,
    event_type TEXT NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ
);
```

仍然可能发生：

MQ发布成功
   ↓
标记 published_at 前崩溃
   ↓
再次发布

所以：Outbox解决“可靠登记和最终发送”，**幂等消费**解决”重复处理“。两者要配合使用。

多个发布器并发时，还需要领取任务、锁或租约机制，而不是简单SELECT后发送。
