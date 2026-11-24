"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  profileTask,
  routeTask,
  evaluateOrder,
  renderAuthoritativeReply,
  buildModelRequest,
  runTask,
} = require("./router-demo.cjs");

test("金额任务走确定性代码路线", () => {
  const profile = profileTask({
    type: "amount-check",
    orderId: "A1024",
  });

  assert.equal(routeTask(profile).name, "deterministic_code");
});

test("订单金额超过阈值时需要人工审核", () => {
  const result = evaluateOrder("A1024");

  assert.equal(result.ok, true);
  assert.equal(result.needsManualReview, true);
  assert.match(renderAuthoritativeReply(result), /需要人工审核/);
});

test("订单不存在时不生成审核结论", () => {
  const result = evaluateOrder("NOT-FOUND");

  assert.equal(result.ok, false);
  assert.match(result.error, /未找到订单/);
});

test("图片任务缺少附件时请求补充输入", () => {
  const profile = profileTask({
    type: "photo-check",
    attachments: [],
  });

  assert.equal(routeTask(profile).name, "need_input");
});

test("图片任务有附件时仅进入图片计划路线", async () => {
  const result = await runTask({
    type: "photo-check",
    attachments: [{ type: "image" }],
  });

  assert.equal(result.route.name, "vision_plan");
  assert.equal(result.status, "not_implemented");
});

test("不支持的任务类型直接拒绝", () => {
  assert.throws(
    () => profileTask({ type: "execute-refund" }),
    /不支持的任务类型/,
  );
});

test("政策分析请求开启推理模式", () => {
  const body = buildModelRequest(
    "reasoning_text",
    "请分析提供的规则。",
  );

  assert.equal(body.thinking.type, "enabled");
  assert.equal(body.reasoning_effort, "high");
});

test("订单任务缺少订单编号时拒绝处理", () => {
  assert.throws(
    () => profileTask({ type: "amount-check" }),
    /需要提供订单编号/,
  );
});
