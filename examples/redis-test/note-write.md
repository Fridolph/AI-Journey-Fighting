我们过一下常用的 7 种数据结构：

- String 字符串，Redis基础键值对
- Hash 哈希，内部包含对字段对
- List 列表，双向链表，队列
- Set 集合，无序、不重复的元素集合
- ZSet 有序集合，带分数排序的集合
- Bitmap 位图，基于比特位的操作（0或1）
- Geo 地理空间，存储和计算经纬度信息

---

## String 一个key对应一个值

### 验证码：保存、过期、验证、删除

```redis
SET learn:vertifacation:mobile:13800138000 "666888" EX 300

GET learn:verification:mobile:13800138000

TTL learn:verification:mobile:13800138000
```

解释一下：SET 保存验证码，在GUI中（navicat）新建查询

输入这条 执行，就真的写入Redis持久化了

GET learn:verification:mobile:13800138000

注意拿到的是字符串 "666888"

TTL learn:verification:mobile:13800138000

300秒后过去，再 GET这个key，value为 null

说明一下，用冒号是属于约定习惯吧：

业务前缀:资源类型:资源标识

> 注：真实业务还需要防止重复使用、限制发送频率和错误尝试次数。单纯 GET -> 比较 -> DEL 不是原子的，并发情况下可能重复验证；可以使用 Lua 将读取、比较、删除合并执行

### 登录会话：保存的是 会话ID -> 用户信息

```redis
SET learn:session:random-session-id "1001" EX 86400

GET learn:session:random-session-id
```

可以理解如下：

浏览器 Cookie 携带随机 Session ID ->
后端根据 Session ID 查询 Redis ->
得到用户ID 为 1001 ->
再进行权限校验

这里Redis保存的是服务端会话状态，不是说所有 JWT 都必须放进Redis

若退出登录，可执行 `DEL learn:session:random-session-id`

> 生产环境的 Session ID 必须不可预测，不能用示例中的固定值

### 阅读量：原子自增

```redis
INCR learn:counter:article:1024
INCR learn:counter:article:1024
INCRBY learn:counter:article:1024 10

GET learn:counter:article:1024
```

最后GET的结果是 12。

这里为什么不用在 node.js 服务端进行自增？ 因为两个请求可能同时读到相同的旧值，造成更新丢失。

`INCR`本身是原子操作，适合并发计算。但 自增 + 设置过期时间 是两个命令，组合起来不自动具备原子性。

### 分布式锁：不能只写"locked"

```redis
SET learn:lock:order:2001 "request-uuid-A" NX EX 10
```

- `NX` key不存在时才设置
- `EX 10` 10秒后自动过期
- "request-uuid-A" 当前持锁者的唯一标识

返回OK，成功获得锁； 返回空值，锁已存在，没有获得锁。

为什么要用唯一标识？

A 的锁到期 -> B获得同一个锁 -> A执行完毕 -> 如果A 直接DEL，就可能删除B的锁

因此释放锁必须原子地检查持锁者再删除，例如：

`EVAL "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end" 1 learn:lock:order:2001 "request-uuid-A"
`

大概是说，业务执行超过10秒，锁可能提前失效。生产场景需要考虑续期、幂等，以及必要时使用fencing token等机制，不能只靠这个简单例子保证所有情况下的互斥。

## Hash 一个key对应多个字段

### 1. 用户信息：可以单独修改一个字段

```redis
HSET learn:user:1001 name "张三" age 28 city "北京"

HGET learn:user:1001 name

HGETALL learn:user:1001
```

结构逻辑：

- 表示要设置一个 key 为 HSET learn:user:1001 的哈希结构
- 后面的第一个空格都是 key value 的格式
- 如 name -> "张三"
- age -> 28
- city -> "北京"

`HGET learn:user:1001 name` -> 张三

`HGETALL learn:user:1001` -> name "张三" age 28 city "北京"

其他修改、删除一样，就不一一例举了。

### 2. 购物车：商品ID是字段，数量是值

```redis
HSET learn:cart:user:1001 product:10086 2 product:10087 1

HGETALL learn:cart:user:1001
<!-- product:10086 2 product:10087 1 -->
```

### 3. AI 会话元信息

```redis
HSET learn:agent:conversation:2001 summary "用户正在学习 pgvector" model "deepseek-chat" last_message_id "501"

EXPIRE learn:agent:conversation:2001 3600
```

适合保存：

- 会话摘要
- 使用的模型
- 最后一条消息ID
- 当前工作流状态

完整且不断增长的聊天历史不建议全部塞进一个Hash字段，否则每次读取、修改都可能处理大块JSON.
消息历史可以用 List 做短期缓存，PostgreSQL做持久化。

## List 有顺序、允许重复

### 1. 浏览历史：最新的放左边

依次执行：

```redis
LPUSH learn:history:user:1001 "查看 Redis 课程"
LPUSH learn:history:user:1001 "查看 PostgreSQL 课程"
LPUSH learn:history:user:1001 "查看 AI Agent 课程"

LRANGE learn:history:user:1001 0 -1

<!-- 顺序是 -->
0：查看 AI Agent 课程
1：查看 PostgreSQL 课程
2：查看 Redis 课程
```

### 简单队列：右进左出

生产者 `RPUSH learn:queue:task "生成摘要" "向量入库"`

右边进 -> `["生成摘要"]` -> `["生成摘要", "向量入库"]`

消费者 `LPOP learn:queue:task`

左边pop，所以执行后结果为 -> `["向量入库"]`

队列为空时等待最多 5 秒：

`BLPOP learn:queue:task 5`

BLPOP 会等待新任务，而不是让应用不停轮询。

但简单LPOP队列不保证任务处理成功：取出后消费者崩溃，任务就可能丢失。重要任务应考虑处理中队列、确认和重试，或Redis Streams、BullMQ 等方案

## Set 无序、不重复

### 1. 每日签到：天然去重

```redis
SADD learn:sign:20261229:users 1001 1002 1003
SADD learn:sign:20261229:users 1001

SISMEMBER learn:sign:20261229:users 1001
```

- 1 存在，已签到
- 0 不存在，未签到

统计签到人数：

`SCARD learn:sign:20261229:users` -> 3

SET 不保证成员返回的顺序。大集合也不建议直接 SMEMBERS 全量读取，可以用 SSCAN 渐进遍历。

### 2. 共同好友：集合交集

```redis
SADD learn:friends:user:1001 2001 2002 2003
SADD learn:friends:user:1002 2002 2003 2004

SINTER learn:friends:user:1001 learn:friends:user:1002

<!-- 结果为 2002、2003 -->
```

- `SINTER` 两边都有：交集
- `SUNION` 任一边有：并集
- `SDIFF A B` A有，B没有：差集

## ZSet：成员唯一，按分数排序

### 1. 用户积分榜

```redis
ZADD learn:rank:points 100 "user:1001" 80 "user:1002" 120 "user:1003"

<!-- 结果如下： -->
user:1002 → 80
user:1001 → 100
user:1003 → 120
```

### 2. 定时任务：分数也可以是时间戳

`ZADD learn:scheduled:tasks 1800000000 "task:1001" 1800000060 "task:1002"`

这里分数表示计划执行时间，而不是热度。

不过 ZSet 本身不会到时间自动执行任务，仍需要消费者查找并领取到期任务，并处理并发领取和失败重试。

## Bitmap 按位置保存 0/1

### 1. 每个用户一个月的签到记录

约定

第 1 天 → offset 0
第 2 天 → offset 1
……
第 5 天 → offset 4

```redis
SETBIT learn:sign:user:1001:202612 4 1
SETBIT learn:sign:user:1001:202612 9 1

BITCOUNT learn:sign:user:1001:202612

<!-- 统计签到天数 2 -->
```

这里说一下为什么省内存：

一个月最多31天，理论上只需要31个二进制位，即4字节的位数据。 但这只是位数据大小，不是 Redis key的总内存占用，还要算Key、对象和分配器等开销。

## Geo 保存位置、计算距离、查附近等

暂不展开。


单值 String，多字段 Hash；有序可重复 List，无序去重 Set；带分排名 ZSet；布尔状态 Bitmap；附近位置 Geo。
