PG 关系型数据库，支持加对应的向量字段用于语义检索。

PostgreSQL 只需要在原本的消息列表上，多加一个向量字段，不需要额外的数据库，不需要双写，不需要维护两套系统。所有的消息，会话，用户数据，向量语义特征，全部存在同一张表里。

查询时更简单，不用先查Milvus，再查MySQL，再手动拼接结果。

一条 SQL 就能同时做到：

```sql
-- AI 长期记忆：根据用户ID + 语义检索历史消息
SELECT m.*
FROM MESSAGE m
JOIN conversations c
ON m.conversation_id = c.id
WHERE
    c.user_id = '待查用户ID' -- 只查这个用户
AND c.id = '待查会话ID' -- 只查这个会话
ORDER BY
    m.embedding <==> '[1.2, 0.5, 0.8, ...]' -- 向量相似度检索
LIMIT 5;
```

AI时代最需要的能力： 业务关系 + 向量检索 完美融合

---

```ts
async function searchSimilarMessages(conversationId, searchText, limit = 5) {
  const vector = await getEmbeddings().embedQuery(searchText);
  const { rows } = await query(
    `SELECT id, conversation_id, role, content, created_at,
            1 - (embedding <=> $1::vector) AS similarity
     FROM messages
     WHERE conversation_id = $2 AND embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector
     LIMIT $3`,
    [JSON.stringify(vector), conversationId, limit],
  );
  return rows;
}
```

先理解整体流程：

- searchText 向量相似度怎么查
- embedding 模型生成搜索向量
- 与数据库中的消息向量计算余弦距离
- 距离从小到大排序
- 返回前limit条消息

这里是语义检索，不是LIKE那种关键词匹配，即使消息没有完全相同的词，也可能因语义接近被检索出来。

### embedding <==>$1::vector**

- embedding 数据库存储的向量
  - 来源于 embedding vector(1024) 每条withEmbedding的消息都带有向量
- <==>余弦距离运算符
- $1::vector 本次搜索向量
  - 把第一个参数转换为向量类型

对应上述代码中的 [JSON.stringify(vector), conversationId, limit]

在 postgresql 中 **$1::vector** 表示把这个字符串转换为 pgvector的 **vector** 类型。

`::` 是postgresql类型转换语法，等价写法是：

`CAST($1 AS vector)` 这里不是把文本变向语义向量。语义向量已经由模型生成；SQL只是把它的字符串表示转换成数据库可以计算的向量类型。

**<=>:pgvector 的余弦距离运算符**

embedding <=> $1::vector

意思是：计算当前消息向量和搜索向量的余弦距离。

- 距离越小，向量方向越接近，通常语义越相似
- 距离为0，表示两个非零向量方向一致，不要求数值完全相同
- 一般数学意义下，余弦距离范围为 0 ~ 2 之间

### 为什么用 1 - (...) AS similarity

1 - (embedding <=> $1::vector) AS similarity

注意： <==> 返回的是距离， 所以再用 1 - 距离，才得到余弦相似度

