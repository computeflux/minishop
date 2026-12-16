/**
 * Quick Start 代码片段构建（纯函数，便于单测渲染结果）。
 *
 * ⚠️ Bearer 命令必须渲染为 shell 环境变量引用 `$COMPUTEFLUX_API_KEY`：
 * 用户复制命令后 export 该变量即可直接运行。
 * 历史 bug（QA-R2）：模板字符串里写 `$\${apiKeyEnv}` 会渲染出 `$$`，
 * 被 shell 展开为进程 PID，导致命令不可用 —— 禁止回退。
 */

/** API Key 环境变量名（与 Quick Start 第 1 步的 export 命令一致）。 */
export const API_KEY_ENV = "COMPUTEFLUX_API_KEY";

export interface CurlCommandOptions {
  /** API 端点（含 /v1），如 https://api.example.com/v1 */
  endpoint: string;
  /** 模型完整标识，如 MetaMaskBail/deepseek-flash */
  modelId: string;
  /** 是否附带 "stream": true（SSE 流式） */
  stream?: boolean;
}

/**
 * 构建第 1 步的 export 命令（设置 API Key 环境变量）。
 * 必须与 buildCurlCommand 引用的变量名一致（$COMPUTEFLUX_API_KEY），复制即可运行。
 */
export function buildExportCommand(): string {
  return `export ${API_KEY_ENV}=<your-computeflux-api-key>`;
}

/**
 * 构建 cURL 调用命令（OpenAI 兼容 /chat/completions）。
 * Bearer 令牌以 shell 环境变量 `$COMPUTEFLUX_API_KEY` 引用，复制即可运行。
 */
export function buildCurlCommand({ endpoint, modelId, stream = false }: CurlCommandOptions): string {
  const streamLine = stream ? `\n    "stream": true,` : "";
  const curlBin = stream ? "curl -N" : "curl";
  return `${curlBin} ${endpoint}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $${API_KEY_ENV}" \\
  -d '{
    "model": "${modelId}",${streamLine}
    "messages": [
      {"role": "user", "content": "Hello, ComputeFlux!"}
    ]
  }'`;
}