# Model Router 教学示例

对应笔记：`docs/agents/agent-course/08-model-router.md`

演示「任务画像 → 路由 → 执行」三段式，以及**模型只做候选、业务代码做结论**的边界。

## 结构

| 文件 | 作用 |
| --- | --- |
| `router-demo.cjs` | 任务画像、路由、规则计算、模型调用、模板兜底 |
| `router-demo.test.cjs` | 8 个基础测试：路线、边界、拒绝非法任务 |

## 运行

```bash
# 无 Key：文本路线跳过模型调用，只跑本地规则
node router-demo.cjs

# 有 Key：读取 .env 后真实调用
cp .env.example .env   # 填入 DEEPSEEK_API_KEY
node --env-file=.env router-demo.cjs

# 测试
node --test router-demo.test.cjs
```

建议 Node.js 22.12+（`--env-file`、内置 `fetch`、`node:test`）。

## 四条路线

| 任务 | 路线 | 是否调用模型 |
| --- | --- | --- |
| 金额阈值判断 | `deterministic_code` | 否 |
| 客服回复改写 | `normal_text` | 有 Key 时调用，仅产出候选 |
| 政策分析 | `reasoning_text` | 有 Key 时调用，仅供参考 |
| 商品照片检查 | `vision_plan` | 否，只返回处理建议 |

## 边界（重要）

- 订单、规则均为**本地模拟**，不连接真实系统。
- **不执行退款**，也不代表退款已批准。
- 图片路线**不读取图片、不调用视觉模型**。
- 无 Key 时不伪造模型结果，只返回 `skipped`。
- 客服回复以确定性模板为准，模型改写只作候选、不自动发送。
- 显式 `task.type` **不是权限校验**，真实系统必须独立鉴权。

## 测试之外还要补的

- 阈值等于 / 低于 / 高于边界；
- 模型超时、异常响应、`finish_reason !== 'stop'`；
- 权限与跨租户访问；
- 真实订单 / 规则服务集成；
- 提示注入与恶意附件；
- 路由误判与降级路径。

完整清单见笔记「七、给路由器补充测试」与「九、企业实践」。
