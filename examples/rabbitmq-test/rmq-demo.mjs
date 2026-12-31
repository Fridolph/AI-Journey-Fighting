import "dotenv/config";
import amqp from "amqplib";
import { randomUUID } from "node:crypto";

const QUEUE = "learn.document.tasks.2";

async function main() {
  const mode = process.argv[2];
  // const url = process.env.RABBITMQ_URL;
  const url = "amqp://admin:admin@localhost:5672";

  if (!["send", "consume"].includes(mode)) {
    throw new Error("用法：node src/rabbitmq-demo.mjs send|consume");
  }

  if (!url) {
    throw new Error("请在 .env 中设置 RABBITMQ_URL");
  }

  // 1. 连接到你 Docker 中运行的 RabbitMQ。
  const connection = await amqp.connect(url);

  connection.on("error", (error) => {
    console.error("RabbitMQ 连接异常：", error.message);
  });

  // 2. 在连接中创建通道，后续操作通过通道执行。
  const channel = await connection.createConfirmChannel();

  channel.on("error", (error) => {
    console.error("RabbitMQ 通道异常：", error.message);
  });

  // 3. 确保队列存在；不存在就创建，存在且配置一致则复用。
  await channel.assertQueue(QUEUE, {
    durable: true,
  });

  if (mode === "send") {
    const task = {
      taskId: randomUUID(),
      documentId: "docx_0001",
      fileName: "report.pdf",
      action: "build-index",
      createdAt: new Date().toISOString(),
    };

    try {
      // 4. 把对象转换为字节数据，发送到队列。
      // Confirm Channel 的回调用于等待 RabbitMQ 发布确认。
      await new Promise((resolve, reject) => {
        channel.sendToQueue(
          QUEUE,
          Buffer.from(JSON.stringify(task)),
          {
            persistent: true,
            contentType: "application/json",
            messageId: task.taskId,
          },
          (error) => {
            if (error) reject(error);
            else resolve();
          },
        );
      });

      console.log("任务已发送，RabbitMQ 已确认：", task);
    } finally {
      await channel.close();
      await connection.close();
    }

    return;
  }

  // 5. 最多持有一条未确认消息，方便观察逐条处理。
  await channel.prefetch(1);

  // 6. 注册消费者，等待 RabbitMQ 投递任务。
  await channel.consume(
    QUEUE,
    async (message) => {
      if (!message) return;

      try {
        const task = JSON.parse(message.content.toString("utf8"));

        console.log("\n收到任务：", task);
        console.log(`开始处理文档：${task.fileName}`);

        // 模拟耗时业务；以后替换为真正的索引处理代码。
        await new Promise((resolve) => {
          setTimeout(resolve, 5000);
        });

        console.log("模拟处理完成");

        // 7. 处理成功后，通知 RabbitMQ 该任务已完成。
        channel.ack(message);
        console.log("已发送 ACK");
      } catch (error) {
        console.error("处理失败：", error.message);

        // 入门示例：拒绝且不重新入队。
        // 未配置死信队列时，消息会被丢弃。
        channel.nack(message, false, false);
      }
    },
    {
      noAck: false,
    },
  );

  console.log(`消费者已启动，正在等待队列：${QUEUE}`);
  console.log("按 Ctrl+C 停止这个学习示例");
}

main().catch((error) => {
  console.error("运行失败：", error.message);
  process.exitCode = 1;
});
