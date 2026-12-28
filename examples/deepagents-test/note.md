之前已经学了 LangChain LangGraph 可以实现一些基础的定制化Agent了。

但想要做一个复杂的，从头实现就比较麻烦，基于LangGraph封装 半成品的 Agent 框架 -> DeepAgents

---


如果说 LangChain是乐高积木；那LangGraph是搭建复杂工作流的底层蓝图；那DeepAgents 就是提前搭好主体结构的办成品毛坯房。

需要的底层依赖：

- LangGraph 的状态管理 State
- 循环路由
- 持久化执行能力 CheckPointer

上层直接内置了：

- 任务规划
- 长期记忆
- 子Agent调度
- 上下文压缩

等核心能力，它最大的优势就是大幅度降低复杂Agent的开发门槛。原生 LangGraph 适合极致自定义、底层深度开发

DeepAgents适合快速落地复杂Agent应用，比如深度调研，代码开发，多步骤业务执行，多智能体协作等场景。

它帮我们跳过重复的底层基建，直接聚焦Agent的业务逻辑与能力迭代，是LangGraph生态里面向生产落地的高阶封装方案。

---

大概了解一下 deepAgents 的中间件

- FilesystemMiddleware 文件系统工具 ls 读写文件 grep glob 等，大结果可卸载到 backend
- subAgentMiddleWare 子代理委派，提供 task 工具
- SummarizationMiddleware 对话过长时摘要 + 历史卸载到backend
- patchToolCallsMiddleware 修复 tool_call / ToolMessage 不匹配（如Gemini 400）
- SkillsMiddleware 从路径加载skills(skill.md) 注入系统提示
- MemoryMiddleware 从 AGENTS.md 等路径加载长期记忆
- asyncSubAgentMiddleware 远程异步子代理（不做了解）
