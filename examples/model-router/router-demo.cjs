"use strict";

// 本地模拟数据：真实业务中应通过已授权的订单服务获取。
// 金额统一使用“分”，避免直接用浮点元金额做比较。
const ORDERS = new Map([
  [
    "A1024",
    {
      id: "A1024",
      refundAmountCents: 300000,
    },
  ],
]);

// 本地模拟规则：真实业务应读取已生效、可追溯的规则版本。
const REVIEW_THRESHOLD_CENTS = 200000;

// 演示输入大小限制，按 UTF-8 字节计算，不是 Token 限制。
const MAX_TEXT_BYTES = 16 * 1024;

/**
 * 生成任务画像。
 *
 * 示例使用显式 task.type，避免仅靠关键词猜测。
 * 真实系统仍需认证、授权，并验证任务类型和输入来源。
 */
function profileTask(task) {
  if (!task || typeof task !== "object") {
    throw new Error("任务必须是对象。");
  }

  const allowedTypes = new Set([
    "amount-check",
    "rewrite-reply",
    "policy-analysis",
    "photo-check",
  ]);

  if (!allowedTypes.has(task.type)) {
    throw new Error("不支持的任务类型。");
  }

  const text = typeof task.userText === "string" ? task.userText : "";

  if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) {
    throw new Error("输入文本超过演示大小限制。");
  }

  if (task.type === "policy-analysis" && !text.trim()) {
    throw new Error("政策分析任务需要提供分析文本。");
  }

  if (
    (task.type === "amount-check" || task.type === "rewrite-reply") &&
    (typeof task.orderId !== "string" || !task.orderId.trim())
  ) {
    throw new Error("订单任务需要提供订单编号。");
  }

  return {
    type: task.type,
    userText: text,
    orderId: task.orderId,
    hasImage:
      Array.isArray(task.attachments) &&
      task.attachments.some((item) => item?.type === "image"),
  };
}

/**
 * 选择路线。
 *
 * 这里的规则仅用于演示：
 * - type 不能替代授权；
 * - hasImage 只是用户提供的元数据，不代表文件已验证；
 * - 所有真实业务操作仍由服务端独立校验。
 */
function routeTask(profile) {
  switch (profile.type) {
    case "amount-check":
      return {
        name: "deterministic_code",
        reason: "明确的金额阈值比较由业务代码执行。",
      };

    case "rewrite-reply":
      return {
        name: "normal_text",
        reason: "业务结论由代码确定，模型仅可生成候选表达。",
      };

    case "policy-analysis":
      return {
        name: "reasoning_text",
        reason: "多条件文本分析可以使用模型辅助。",
      };

    case "photo-check":
      return profile.hasImage
        ? {
            name: "vision_plan",
            reason: "任务需要图片证据，示例仅返回处理建议。",
          }
        : {
            name: "need_input",
            reason: "图片检查任务缺少图片附件。",
          };

    default:
      throw new Error("无法识别任务路线。");
  }
}

/**
 * 根据模拟数据计算审核结论。
 *
 * 示例只判断一个阈值，不构成完整退款资格判断。
 */
function evaluateOrder(orderId) {
  const order = ORDERS.get(orderId);

  if (!order) {
    return {
      ok: false,
      error: "未找到订单，无法计算审核结论。",
    };
  }

  if (
    !Number.isSafeInteger(order.refundAmountCents) ||
    order.refundAmountCents < 0
  ) {
    throw new Error("订单金额无效。");
  }

  const needsManualReview =
    order.refundAmountCents > REVIEW_THRESHOLD_CENTS;

  return {
    ok: true,
    orderId: order.id,
    refundAmountCents: order.refundAmountCents,
    thresholdCents: REVIEW_THRESHOLD_CENTS,
    needsManualReview,
  };
}

// 示例中的金额数据均为非负安全整数。
function formatCents(cents) {
  const yuan = Math.floor(cents / 100);
  const fen = String(cents % 100).padStart(2, "0");
  return `${yuan}.${fen}`;
}

/**
 * 由代码生成权威展示文本。
 * 模型不可用或模型候选内容未经审核时，使用该模板。
 */
function renderAuthoritativeReply(result) {
  const conclusion = result.needsManualReview
    ? "需要人工审核"
    : "按当前金额阈值规则无需人工审核";

  return (
    `订单 ${result.orderId} 的退款金额为 ` +
    `${formatCents(result.refundAmountCents)} 元，` +
    `审核阈值为 ${formatCents(result.thresholdCents)} 元，` +
    `${conclusion}。这不代表退款已经批准或执行。`
  );
}

/**
 * 生成模型请求配置。
 * 配置以目标服务当前接口支持情况为准。
 */
function buildModelRequest(routeName, userText) {
  const isReasoning = routeName === "reasoning_text";

  if (!isReasoning && routeName !== "normal_text") {
    throw new Error("当前路线不支持文本模型调用。");
  }

  return {
    model: isReasoning
      ? process.env.DEEPSEEK_REASONING_MODEL || "deepseek-v4-pro"
      : process.env.DEEPSEEK_TEXT_MODEL || "deepseek-flash",
    messages: [
      {
        role: "system",
        content: isReasoning
          ? "你是业务分析助手。只根据提供的资料分析，指出缺失信息。" +
            "结论仅供参考，不得声称已查询订单或执行退款。"
          : "你是客服文案助手。只改写提供的内容，不得改变事实，" +
            "不得声称退款已经批准或执行。",
      },
      {
        role: "user",
        content: userText,
      },
    ],
    thinking: {
      type: isReasoning ? "enabled" : "disabled",
    },
    ...(isReasoning ? { reasoning_effort: "high" } : {}),
    max_tokens: 300,
    stream: false,
  };
}

/**
 * 调用 DeepSeek。
 *
 * 未配置 Key 时只返回预览状态，不发送网络请求。
 * 不打印 API Key、完整请求、原始响应或推理内容。
 */
async function callDeepSeek({ routeName, userText }) {
  const body = buildModelRequest(routeName, userText);
  const apiKey = process.env.DEEPSEEK_API_KEY;

  if (!apiKey) {
    return {
      status: "skipped",
      model: body.model,
      message: "未配置 API Key，模型调用已跳过。",
    };
  }

  const startedAt = Date.now();

  try {
    const response = await fetch(
      "https://api.deepseek.com/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      },
    );

    if (!response.ok) {
      return {
        status: "failed",
        message: `模型服务返回 HTTP ${response.status}。`,
      };
    }

    const data = await response.json();
    const choice = data.choices?.[0];
    const content = choice?.message?.content;

    if (typeof content !== "string" || !content.trim()) {
      return {
        status: "failed",
        message: "模型未返回有效文本。",
      };
    }

    return {
      status: "ok",
      model: body.model,
      latencyMs: Date.now() - startedAt,
      content,
      finishReason: choice.finish_reason ?? "unknown",
      usage: data.usage
        ? {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          }
        : null,
    };
  } catch (error) {
    return {
      status: "failed",
      message:
        error?.name === "TimeoutError" || error?.name === "AbortError"
          ? "模型调用超时。"
          : "模型调用失败，请检查网络和服务配置。",
    };
  }
}

/**
 * 根据路线执行任务。
 */
async function runTask(task) {
  const profile = profileTask(task);
  const route = routeTask(profile);

  if (route.name === "need_input") {
    return {
      route,
      status: "need_input",
      message: "请先提供商品图片。",
    };
  }

  if (route.name === "vision_plan") {
    return {
      route,
      status: "not_implemented",
      message:
        "当前示例未读取图片，也未调用视觉模型；" +
        "应接入图片能力，并根据业务要求进行校验或人工复核。",
    };
  }

  if (route.name === "deterministic_code") {
    const result = evaluateOrder(profile.orderId);

    return {
      route,
      status: result.ok ? "ok" : "not_found",
      result,
      message: result.ok
        ? renderAuthoritativeReply(result)
        : result.error,
    };
  }

  if (route.name === "normal_text") {
    const result = evaluateOrder(profile.orderId);

    if (!result.ok) {
      return {
        route,
        status: "not_found",
        message: result.error,
      };
    }

    const authoritativeMessage = renderAuthoritativeReply(result);
    const model = await callDeepSeek({
      routeName: route.name,
      userText: authoritativeMessage,
    });

    return {
      route,
      status: "ok",
      result,
      // 对外使用确定性模板；模型候选不自动作为业务结论。
      authoritativeMessage,
      modelCandidate:
        model.status === "ok" && model.finishReason === "stop"
          ? model.content
          : null,
      modelStatus: model.status,
      modelFinishReason: model.finishReason ?? null,
      modelNotice:
        model.status === "ok" && model.finishReason !== "stop"
          ? "模型输出未正常结束，候选文本已丢弃。"
          : model.message ?? null,
    };
  }

  const model = await callDeepSeek({
    routeName: route.name,
    userText: profile.userText,
  });

  if (model.status !== "ok") {
    return {
      route,
      status: model.status,
      message: model.message,
    };
  }

  if (model.finishReason !== "stop") {
    return {
      route,
      status: "incomplete",
      message: "模型输出未正常结束，请重新处理或转人工。",
      finishReason: model.finishReason,
    };
  }

  return {
    route,
    status: "ok",
    advisoryOnly: true,
    message:
      "以下为模型辅助分析，不代表订单数据已核实，也不构成退款授权。",
    analysis: model.content,
    usage: model.usage,
    latencyMs: model.latencyMs,
  };
}

async function main() {
  const tasks = [
    {
      type: "amount-check",
      orderId: "A1024",
    },
    {
      type: "rewrite-reply",
      orderId: "A1024",
    },
    {
      type: "policy-analysis",
      userText:
        "用户称商品签收 3 天、不是生鲜、退款金额 3000 元。" +
        "规则：普通商品签收 7 天内可退款；" +
        "生鲜不支持无理由退款；" +
        "超过 2000 元需要人工审核；" +
        "存在风控标记时必须人工复核。" +
        "请说明可能的处理流程，并指出尚未确认的信息。",
    },
    {
      type: "photo-check",
      attachments: [{ type: "image" }],
    },
  ];

  for (const task of tasks) {
    console.log(`\n===== ${task.type} =====`);

    try {
      const result = await runTask(task);
      console.dir(result, { depth: null });
    } catch (error) {
      console.error("任务处理失败：", error.message);
    }
  }
}

// 既能直接运行，也能供测试文件导入。
if (require.main === module) {
  main().catch(() => {
    console.error("程序启动失败。");
    process.exitCode = 1;
  });
}

module.exports = {
  profileTask,
  routeTask,
  evaluateOrder,
  renderAuthoritativeReply,
  buildModelRequest,
  runTask,
};
