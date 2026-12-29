import "dotenv/config";
import { OpenAIEmbeddings } from "@langchain/openai";

// const embeddings = new OpenAIEmbeddings({
//   apiKey: process.env.EMBEDDING_API_KEY,
//   model: process.env.EMBEDDING_MODEL,
//   dimensions: 1024,
//   configuration: {
//     baseURL: process.env.EMBEDDING_URL,
//   },
// });

async function main() {
  const apiKey = process.env.EMBEDDING_API_KEY?.trim();
  const baseURL = process.env.EMBEDDING_URL?.trim();
  const model = process.env.EMBEDDING_MODEL?.trim();

  console.log("配置检查:", {
    workingDirectory: process.cwd(),
    apiKeyConfigured: Boolean(apiKey),
    baseURL: baseURL || "未配置",
    model: model || "未配置",
  });

  if (!apiKey) {
    throw new Error("缺少 EMBEDDING_API_KEY");
  }

  if (!baseURL) {
    throw new Error("缺少 EMBEDDING_URL");
  }

  if (!model) {
    throw new Error("缺少 EMBEDDING_MODEL");
  }

  const embeddings = new OpenAIEmbeddings({
    apiKey,
    model,
    dimensions: 1024,
    configuration: {
      baseURL,
    },
  });

  const vector = await embeddings.embedQuery("你好，请介绍一下 PostgreSQL");

  console.log("embedding 调用成功");
  console.log("向量维度:", vector.length);
  console.log("前 5 个数值:", vector.slice(0, 5));

  if (vector.length !== 1024) {
    throw new Error(
      `向量维度为 ${vector.length}，与数据库 vector(1024) 不一致`,
    );
  }
}

main().catch((err) => {
  console.error("embedding 调用失败:", err);
  process.exitCode = 1;
});
