# Transformer 架构 · 学习笔记

> 这一组笔记从「Agent 调用 LLM」回到模型内部：先看 Transformer 的三种常见形态与文本进入模型的过程，再拆开 Q/K/V 注意力、FFN、KV Cache 和自回归生成链路。

## 这套笔记回答什么

- 为什么说大模型是「根据上下文预测下一个 Token」的概率模型？
- Encoder-only、Decoder-only、Encoder-Decoder 分别适合什么？
- 文本如何变成 Token、Embedding 和带位置信息的向量？
- Q、K、V 如何算出注意力权重，KV Cache 到底省了什么？
- 训练阶段与推理阶段有什么本质区别？
- 贪心、Top-K、Top-P、Temperature 分别控制什么？

## 篇目

| 篇目 | 内容 | 配图 |
| --- | --- | --- |
| [01｜从 Token 到 Transformer：大模型底层架构一览](./01-transformer-architecture.md) | Agent 与 LLM 的关系、三种 Transformer 形态、文本进入模型的 5 步、训练 vs 推理 | Agent 原理图、架构总结图、训练流程图、训练与推理对照图 |
| [02｜QKV 注意力与自回归生成链路详解](./02-attention-and-generation.md) | Q/K/V 投影与因果注意力、FFN、输出层、KV Cache、采样策略、常见误区对照 | QKV 与 FFN 示意图、Decoder 生成链路图 |

## 阅读建议

1. 先读 [01](./01-transformer-architecture.md)，建立整体结构：**文本 → 向量 → 多层 Decoder → 概率分布 → 下一个 Token**。
2. 再读 [02](./02-attention-and-generation.md)，把注意力公式、KV Cache 与采样参数串起来。
3. 想动手验证，可以跑仓库里的单头注意力示例：[attention-demo](https://github.com/Fridolph/AI-Journey-Fighting/tree/main/examples/attention-demo)。
4. 系统课入门篇见 [09｜深入 Transformer：上下文、注意力与内容生成](../agent-course/09-transformer.md)，更偏概念的版本见 [15 · Attention](../foundation/15-attention.md) 与 [11 · Transformer](../foundation/11-transformer.md)。

## 笔记整理说明

- 原始草稿保存在 `drafts/transfomer架构/`（包括 `note1-transfomer架构.md`、`note2-流程详解.md`），这里是整理后的博客版本，配图已复制到本目录 `images/` 下。
- 原稿中有几处容易误导的表述（例如「所有大模型都是 Decoder-only」「Top-K 是累计概率阈值」「KV Cache 每步只计算 Q」等），已在正文与 [02 的对照表](./02-attention-and-generation.md) 中校正。
- 配图为入门示意，个别简化标注（如「全局上下文」「交叉注意力」）以正文说明为准。

## 学习自测

1. 为什么说「预测下一个 Token」不等于模型只看前一个 Token？
2. Decoder-only 的因果掩码在注意力计算里起什么作用？
3. Softmax、Logits、采样策略三者分别做什么？
4. KV Cache 省掉了什么计算，又增加了什么开销？
5. 训练时为什么不需要人工给每条数据打标签？
