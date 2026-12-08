// Запускает официальный GitHub MCP-сервер (github/github-mcp-server) локально в Docker.
// Токен читается из GITHUB_ACCESS_TOKEN в файле .env в корне проекта
// и передаётся серверу как GITHUB_PERSONAL_ACCESS_TOKEN (имя, которое он ожидает).
// Токен не попадает в аргументы командной строки и в .mcp.json.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readEnvVar(name) {
  if (process.env[name]) return process.env[name];
  let text;
  try {
    text = readFileSync(resolve(root, ".env"), "utf8");
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m || m[1] !== name) continue;
    let value = m[2].trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    return value;
  }
  return undefined;
}

const token = readEnvVar("GITHUB_ACCESS_TOKEN");
if (!token) {
  console.error("GITHUB_ACCESS_TOKEN не найден в .env (или пуст). Добавьте строку GITHUB_ACCESS_TOKEN=ваш_токен в .env.");
  process.exit(1);
}

const child = spawn(
  "docker",
  [
    "run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN",
    "ghcr.io/github/github-mcp-server",
    // Без этого флага issue_write/create_pull_request только показывают интерактивную форму
    // и ждут Submit; клиент без поддержки форм их не отображает, и ничего не создаётся.
    "stdio", "--features", "mcp_apps_disable_form_deferral",
  ],
  { stdio: "inherit", env: { ...process.env, GITHUB_PERSONAL_ACCESS_TOKEN: token } },
);
child.on("error", (err) => {
  console.error("Не удалось запустить docker:", err.message);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 0));
