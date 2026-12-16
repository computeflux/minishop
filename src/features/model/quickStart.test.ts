// QA-R2 回归：Quick Start 的 cURL 命令 Bearer 必须渲染为 shell 环境变量
// `$COMPUTEFLUX_API_KEY`，复制即可运行；禁止出现 `$$`（会被 shell 展开为进程 PID）。
import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";

import { buildCurlCommand, buildExportCommand, API_KEY_ENV } from "./quickStart";

const OPTIONS = { endpoint: "https://api.example.com/v1", modelId: "MetaMaskBail/deepseek-flash" };

describe("buildCurlCommand", () => {
  test("Bearer 渲染为 $COMPUTEFLUX_API_KEY 环境变量引用", () => {
    const cmd = buildCurlCommand(OPTIONS);
    expect(cmd).toContain('-H "Authorization: Bearer $COMPUTEFLUX_API_KEY"');
    expect(API_KEY_ENV).toBe("COMPUTEFLUX_API_KEY");
  });

  test("渲染结果不含 $$（QA-R2：$$ 会被 shell 展开为 PID）", () => {
    expect(buildCurlCommand(OPTIONS)).not.toContain("$$");
    expect(buildCurlCommand({ ...OPTIONS, stream: true })).not.toContain("$$");
  });

  test("endpoint 与 modelId 正确渲染", () => {
    const cmd = buildCurlCommand(OPTIONS);
    expect(cmd).toContain("curl https://api.example.com/v1/chat/completions");
    expect(cmd).toContain('"model": "MetaMaskBail/deepseek-flash"');
  });

  test("stream=true 时附带 -N 与 \"stream\": true", () => {
    const cmd = buildCurlCommand({ ...OPTIONS, stream: true });
    expect(cmd).toContain("curl -N https://api.example.com/v1/chat/completions");
    expect(cmd).toContain('"stream": true,');
  });

  test("渲染出的命令是合法 shell 语法（sh -n 静态检查）", () => {
    for (const cmd of [buildCurlCommand(OPTIONS), buildCurlCommand({ ...OPTIONS, stream: true })]) {
      // -n 只做语法检查不执行；语法错误会抛异常
      execSync("sh -n", { input: cmd });
    }
  });

  test("复制后在 shell 中展开为环境变量值而非 PID（模拟真实运行）", () => {
    const cmd = buildCurlCommand(OPTIONS);
    // 从渲染结果中原样摘出 Authorization 头（保持 shell 引号形态）
    const header = cmd.match(/-H "(Authorization: Bearer [^"]+)"/);
    expect(header).not.toBeNull();
    const out = execSync(`sh -c 'echo "${header![1]}"'`, {
      env: { ...process.env, [API_KEY_ENV]: "sk-qa-test-123" },
    })
      .toString()
      .trim();
    expect(out).toBe("Authorization: Bearer sk-qa-test-123");
    // 若命令里是 $$，这里会展开成纯数字 PID
    expect(out).not.toMatch(/Bearer \d+$/);
  });
  test("第 1 步 export 命令与第 2 步 cURL 引用的环境变量一致（复制即可运行）", () => {
    const exportCmd = buildExportCommand();
    expect(exportCmd).toBe(`export ${API_KEY_ENV}=<your-computeflux-api-key>`);
    // curl 命令必须引用 export 设置的同一个变量
    const cmd = buildCurlCommand(OPTIONS);
    expect(cmd).toContain(`$${API_KEY_ENV}`);
    expect(cmd.slice(cmd.indexOf("Bearer "))).toContain(`$${API_KEY_ENV}`);
  });
});