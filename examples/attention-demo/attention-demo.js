"use strict";

// 手工构造的位置和向量，不代表真实 Tokenizer 的切分结果。
// 重复出现的“元”仍是两个独立位置。
const positions = [
  { token: "订单", vector: [0, 0, 0, 0, 1] },
  { token: "A1024", vector: [0, 0, 0, 0, 1] },
  { token: "退款金额", vector: [1, 0, 0, 0, 0] },
  { token: "3000", vector: [1, 0, 0, 0, 0] },
  { token: "元", vector: [0.4, 0.4, 0, 0, 0] },
  { token: "超过", vector: [0, 0, 1, 0, 0] },
  { token: "2000", vector: [0, 1, 0, 0, 0] },
  { token: "元", vector: [0.4, 0.4, 0, 0, 0] },
  { token: "需要", vector: [0, 0, 1, 1, 0] },
  { token: "人工审核", vector: [0.5, 0.5, 1, 1, 0] },
];

// 手工设置的投影权重，仅用于演示。
const head = {
  queryWeights: [1, 1, 1, 1, 0],
  keyWeights: [1, 1, 1, 0.8, 0],
  valueWeights: [1, 1, 1, 1, 0],
};

// 简化投影：逐元素相乘，相当于使用对角矩阵。
// 真实模型通常使用更一般的矩阵投影。
function project(vector, weights) {
  return vector.map((value, index) => value * weights[index]);
}

function dot(a, b) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

function softmax(scores) {
  // 减去最大值，降低指数运算溢出的风险。
  const max = Math.max(...scores);
  const exps = scores.map((score) => Math.exp(score - max));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map((value) => value / total);
}

function weightedSum(values, weights) {
  const result = Array(values[0].length).fill(0);

  for (let i = 0; i < values.length; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] += weights[i] * values[i][j];
    }
  }

  return result;
}

function runAttention(targetIndex) {
  if (
    !Number.isInteger(targetIndex) ||
    targetIndex < 0 ||
    targetIndex >= positions.length
  ) {
    throw new Error("目标位置索引无效。");
  }

  // 模拟因果可见范围：当前位置及其之前的位置。
  const visible = positions.slice(0, targetIndex + 1);
  const query = project(positions[targetIndex].vector, head.queryWeights);

  const keys = visible.map((item) =>
    project(item.vector, head.keyWeights),
  );

  const values = visible.map((item) =>
    project(item.vector, head.valueWeights),
  );

  const scores = keys.map(
    (key) => dot(query, key) / Math.sqrt(query.length),
  );

  const weights = softmax(scores);
  const output = weightedSum(values, weights);

  return {
    query,
    rows: visible.map((item, index) => ({
      position: index,
      token: item.token,
      score: Number(scores[index].toFixed(4)),
      weight: Number(weights[index].toFixed(4)),
    })),
    weightSum: weights.reduce((sum, value) => sum + value, 0),
    output,
  };
}

// 选择最后一个位置，而不是根据 Token 文本查找。
const targetIndex = positions.length - 1;
const result = runAttention(targetIndex);

console.log("目标位置：", targetIndex);
console.log("目标内容：", positions[targetIndex].token);
console.log("Query：", result.query);

console.log("\n可见位置、分数和注意力权重：");
console.table(result.rows);

console.log("权重之和：", result.weightSum.toFixed(6));
console.log(
  "加权汇总后的向量：",
  result.output.map((value) => Number(value.toFixed(4))),
);
