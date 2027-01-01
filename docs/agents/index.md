# 📒 AI学习记录总览

这里记录我从前端走向 AI 应用开发的学习过程。跟课时按章节读，排查具体问题时可以直接从实验进入。

## 最近在练什么

| 学习主题 | 带着问题读 |
| --- | --- |
| [多模态与 OSS 直传](./multimodal/) | 原图已经能预览，为什么作品列表仍然为空？ |
| [RabbitMQ 消息路由与确认](./fullstack/backend/rabbitmq.md) | 如何让向量库和全文检索服务各收到同一份文档？ |
| [Deep Agent 与 Langfuse](./agent-development/19-langfuse-evaluation.md) | 模型答对了 59，怎样检查它是否真的使用了工具？ |

在[项目实战](./projects/)里，用一次文档上传和问答推演三个环节如何衔接。[学习资源](./resources/)列出了对应源码和归档笔记的位置。

---

## 📑 目录导航

### 1. [大模型基础](/agents/foundation/)
- 深度学习基础理论
- Transformer架构详解
- 大语言模型发展历程
- 模型训练与微调技术
- 深入篇：[Transformer 架构学习笔记](./transformer/)（Token → 注意力 → 自回归生成）

### 2. [Agent 系统课](./agent-course/)
- 系统课笔记主线：模型能力 → RAG → Tool / MCP → Agent Loop → 框架 → 工程化
- 保留课程讲解顺序，补充个人理解、实验与踩坑
- 概念提炼同步到 web-dev-handbook，避免两处重复

### 3. [AI 概念地图](/agents/concept-map/)
- 把已学概念、实战 demo、下一步学习目标连成关系图
- 用“自测问题 + 最小改动实验”验证理解
- 后续新增概念时只维护节点和关系数据

### 4. [已发表文章](/articles/)
- 收录已公开发布的 AI 学习文章与阶段复盘
- 保留原文章目录与资源文件，方便一一对应维护
- 适合作为阶段输出与对外分享入口

### 5. [提示词工程](/agents/prompt-engineering/)
- 基础提示词技巧
- 思维链(Chain of Thought)
- 少样本/零样本学习
- 角色设定与场景适配
- 提示词最佳实践
- 安全与对齐

### 6. [Agent开发](./agent-development/)
- 从工具调用、记忆与 RAG 到 LangGraph 多智能体
- 用 Langfuse 追踪工具调用，比较固定用例的评测结果

### 7. [多模态应用](./multimodal/)
- 文生图和参考图编辑，上传签名与图片读取
- [TTS 与 ASR 语音交互](./agent-development/13-tts-stt.md)

### 8. [项目实战](./projects/)
- 从页面现象追到服务端，记录实验条件和排查依据
- 用文档入库推演任务状态、重复投递和回答质量

### 9. [学习资源](./resources/)
- 优质课程推荐
- 经典论文解读
- 开源项目整理
- 工具网站收藏
- 行业资讯动态

### 10. [科普释义](./glossary/)
- BM25、倒排索引、IK分词、Embedding、Rerank 等核心概念的快速索引
- 每个概念用一句话讲清「是什么、为什么、在体系里站哪」
- 按 RAG 数据流编排，先懂检索再懂决策

---

## 全栈开发

从 [NestJS](./fullstack/backend/nestjs.md) 接住请求，按[数据存储与查询需求](./fullstack/database/)选择数据库。遇到需要排队的任务，再看 [RabbitMQ](./fullstack/backend/rabbitmq.md) 的交接与确认。

## 📅 学习里程碑

- 2027-01-01：新增【Transformer 架构学习笔记】01～02，补充 QKV、FFN、KV Cache 与采样策略，配图沉淀到 `docs/agents/transformer/images/`
- 新增[多模态、异步任务和 Agent 评测实验](./projects/)，补充 [Redis 会话记忆](./fullstack/database/redis.md#agent-memory) 和 [PostgreSQL 向量检索](./fullstack/database/postgresql.md#pgvector)

- 2026-11-24：新增【Agent 系统课 · 第一章 01～10 完结】，示例落地 `examples/model-router/`、`examples/attention-demo/`
- 2026-04-01：新增【概念22 · 提示词工程】，完成沟通范式之道学习
- 2026-03-26：项目初始化，完成VitePress文档站点搭建
