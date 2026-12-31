// 在独立的 Nest 实例上验证作品列表。模型和 OSS 写入用本地替身，避免消费额度或改动云端文件。
require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const { ValidationPipe } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('./src/app.module.ts');
const { AiService } = require('./src/ai/ai.service.ts');
const { OssService } = require('./src/ai/oss.service.ts');

async function start() {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  await app.listen(0, '127.0.0.1');
  return app;
}

async function checkList(base, stage, expected) {
  const response = await fetch(base + '/ai/image/list');
  assert.equal(response.status, 200);
  const records = await response.json();
  assert.ok(Array.isArray(records));
  assert.equal(records.length, expected);
  console.log(stage, '→ 作品数', records.length);
  return records;
}

async function run() {
  const app = await start();
  try {
    const base = await app.getUrl();
    await checkList(base, '启动', 0);
    const signature = await fetch(base + '/ai/oss/upload-signature?ext=.png');
    assert.equal(signature.status, 200);
    const { url: imageUrl } = await signature.json();
    // 浏览器直传的目标是 OSS，Nest 没有收到文件或完成回调。这里不真正上传。
    await checkList(base, '获得上传签名，尚未请求生成', 0);

    const ai = app.get(AiService);
    const oss = app.get(OssService);
    // 仅替换本次进程中的外部调用，保留原 Controller、DTO、生成分支和 ImageStore。
    ai.client.syncRequest = async ({ model, input }) => {
      assert.equal(model, 'wan2.6-image');
      assert.ok(input.messages[0].content.some((part) => part.image));
      const content = [{ image: 'https://example.invalid/temporary.png' }];
      return { status_code: 200, output: { choices: [{ message: { content } }] } };
    };
    const generate = () => fetch(base + '/ai/image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '把背景换成雪山', imageUrl }),
    });
    oss.uploadFromUrl = async () => { throw new Error('模拟结果转存失败'); };
    assert.equal((await generate()).status, 500);
    await checkList(base, '模型返回图片，但转存失败（模拟）', 0);

    oss.uploadFromUrl = async () => 'https://example.invalid/edited.png';
    const response = await generate();
    assert.equal(response.status, 201);
    const record = await response.json();
    const [saved] = await checkList(base, '生成和转存均成功（模拟）', 1);
    assert.equal(saved.mode, 'edit');
    assert.equal(saved.id, record.id);
    assert.equal(saved.inputImageUrl, imageUrl);
  } finally {
    await app.close();
  }
  const restarted = await start();
  try {
    await checkList(await restarted.getUrl(), '重新创建 Nest 应用', 0);
  } finally {
    await restarted.close();
  }
}

run().catch((error) => {
  console.error('实验失败', error.name, error.code ?? '', error.stack?.split('\n').find(line => line.includes('image-list-learning.cjs')));
  process.exitCode = 1;
});
