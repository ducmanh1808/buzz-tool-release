#!/usr/bin/env node
// Remote installer for Buzz Tool MCP (Claude Desktop, Codex & Antigravity). Requires Node.js >= 18.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const DEFAULT_REPO = "ducmanh1808/buzz-tool-release";
const SHA256_RE = /^[a-f0-9]{64}$/i;

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (!Number.isFinite(nodeMajor) || nodeMajor < 18) {
  console.error(`Cần Node.js >= 18 (hiện tại: ${process.versions.node}). Tải tại: https://nodejs.org`);
  process.exit(1);
}

const PAIRING_CODE_RE = /^BUZZ-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/;

const CODEX_BUZZ_SECTION_RE = /^\s*\[mcp_servers\.(?:"buzz-tool"|'buzz-tool'|buzz-tool)(?:\.[^\]]+)?\]\s*(?:#.*)?$/;

const TOML_SECTION_RE = /^\s*\[[^\]]+\]\s*(?:#.*)?$/;

function stripMatchingBuzzSections(lines) {
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    if (TOML_SECTION_RE.test(line)) {
      skipping = CODEX_BUZZ_SECTION_RE.test(line);
    }
    if (!skipping) kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
    kept.pop();
  }
  return kept;
}

function extractCodexPairingCode(content) {
  if (!content) return null;
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let inBuzzSection = false;
  for (const line of lines) {
    if (TOML_SECTION_RE.test(line)) {
      inBuzzSection = CODEX_BUZZ_SECTION_RE.test(line);
      continue;
    }
    if (!inBuzzSection) continue;
    const match = /\bBUZZ_PAIRING_CODE\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line);
    if (match) {
      const value = (match[1] ?? match[2] ?? '').trim().toUpperCase();
      if (value) return value;
    }
  }
  return null;
}

function upsertCodexToml(existingContent, { command, serverPath, pairingCode }) {
  const normalized = (existingContent || '').replace(/\r\n/g, '\n');
  const lines = normalized ? normalized.split('\n') : [];
  const kept = stripMatchingBuzzSections(lines);
  const block = [
    '[mcp_servers.buzz-tool]',
    `command = ${JSON.stringify(command)}`,
    `args = [${JSON.stringify(serverPath)}]`,
    '',
    '[mcp_servers.buzz-tool.env]',
    `BUZZ_PAIRING_CODE = ${JSON.stringify(pairingCode)}`,
    'BUZZ_CLIENT = "codex"',
  ];
  return (kept.length > 0 ? [...kept, '', ...block] : block).join('\n') + '\n';
}

function extractJsonPairingCode(content) {
  if (!content || !content.trim()) return null;
  try {
    const parsed = JSON.parse(content);
    const value = parsed?.mcpServers?.['buzz-tool']?.env?.BUZZ_PAIRING_CODE;
    return typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

function extractAntigravityPairingCode(content) {
  return extractJsonPairingCode(content);
}

function extractClaudePairingCode(content) {
  return extractJsonPairingCode(content);
}

function upsertJsonMcpConfig(existingContent, { command, serverPath, pairingCode, client }) {
  let parsed = {};
  if (existingContent && existingContent.trim()) {
    try {
      parsed = JSON.parse(existingContent);
    } catch (err) {
      throw new Error(`File cấu hình JSON bị lỗi, không ghi đè để tránh mất dữ liệu: ${err.message}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('File cấu hình JSON phải là một object ở cấp ngoài cùng.');
    }
  }
  if (parsed.mcpServers !== undefined && (parsed.mcpServers === null || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers))) {
    throw new Error('Trường "mcpServers" trong file cấu hình JSON không hợp lệ.');
  }
  const mcpServers = { ...(parsed.mcpServers || {}) };
  mcpServers['buzz-tool'] = {
    command,
    args: [serverPath],
    env: {
      BUZZ_PAIRING_CODE: pairingCode,
      BUZZ_CLIENT: client,
    },
  };
  return JSON.stringify({ ...parsed, mcpServers }, null, 2) + '\n';
}

function upsertAntigravityJson(existingContent, opts) {
  return upsertJsonMcpConfig(existingContent, { ...opts, client: 'antigravity' });
}

function upsertClaudeJson(existingContent, opts) {
  return upsertJsonMcpConfig(existingContent, { ...opts, client: 'claude' });
}

function resolveClaudeConfigPath(home, platform = process.platform, env = process.env) {
  if (env && env.BUZZ_INSTALL_HOME) {
    return path.join(home, 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'win32') {
    const appData = (env && env.APPDATA) || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'Claude', 'claude_desktop_config.json');
  }
  return path.join(home, '.config', 'Claude', 'claude_desktop_config.json');
}

function readPairingCodeFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').split('\n')[0].trim().toUpperCase();
    return PAIRING_CODE_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

function collectConfiguredCodes(home, platform = process.platform, env = process.env) {
  const read = (...parts) => {
    try {
      return fs.readFileSync(path.join(...parts), 'utf8');
    } catch {
      return '';
    }
  };
  return [
    extractClaudePairingCode(read(resolveClaudeConfigPath(home, platform, env))),
    extractCodexPairingCode(read(home, '.codex', 'config.toml')),
    extractAntigravityPairingCode(read(home, '.gemini', 'config', 'mcp_config.json')),
    extractAntigravityPairingCode(read(home, '.gemini', 'antigravity', 'mcp_config.json')),
  ].filter(Boolean);
}

function writePairingCodeFile(filePath, code, replaced = []) {
  let previous = [];
  try {
    previous = fs.readFileSync(filePath, 'utf8').split('\n');
  } catch { /* first install */ }
  const content = [code, ...new Set([...previous, ...replaced]
    .map((old) => old.trim().toUpperCase())
    .filter((old) => old !== code && PAIRING_CODE_RE.test(old)))].slice(0, 200).join('\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, `${content}\n`, { mode: 0o600, encoding: 'utf8' });
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
        fs.copyFileSync(tmpPath, filePath);
      } else {
        throw renameErr;
      }
    }
    try { fs.chmodSync(filePath, 0o600); } catch { /* noop on Windows */ }
  } finally {
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  }
}

function parseFlag(argv, name) {
  const prefix = `--${name}=`;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}` && i + 1 < argv.length) return argv[i + 1];
    if (argv[i].startsWith(prefix)) return argv[i].slice(prefix.length);
  }
  return null;
}

function readIfExists(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

function normalizeCode(raw) {
  return String(raw || '').trim().toUpperCase();
}

function isValidCode(code) {
  return PAIRING_CODE_RE.test(code);
}

function normalizeClient(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === '1' || value === 'claude') return 'claude';
  if (value === '2' || value === 'codex') return 'codex';
  if (value === '3' || value === 'antigravity') return 'antigravity';
  return null;
}

async function resolveClient(argv) {
  const cliArg = parseFlag(argv, 'client');
  const envVal = process.env.BUZZ_CLIENT;
  const raw = cliArg !== null ? cliArg : (envVal !== undefined && envVal.trim() !== '' ? envVal : null);
  if (raw !== null) {
    const client = normalizeClient(raw);
    if (!client) {
      console.error(`Ứng dụng không hợp lệ: "${raw}". Chỉ hỗ trợ claude, codex hoặc antigravity.`);
      process.exit(1);
    }
    return client;
  }

  if (!process.stdin.isTTY) {
    console.error('Thiếu tham số ứng dụng. Chạy lại với --client claude, --client codex hoặc --client antigravity.');
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const answer = await rl.question('Chọn ứng dụng (1 = Claude Desktop, 2 = Codex, 3 = Antigravity): ');
      const client = normalizeClient(answer);
      if (client) return client;
      console.log('Lựa chọn không hợp lệ. Nhập 1 (Claude Desktop), 2 (Codex) hoặc 3 (Antigravity).');
    }
  } finally {
    rl.close();
  }
}

async function resolvePairingCode(argv, existingCode, clientLabel) {
  const cliArg = parseFlag(argv, 'code');
  const envVal = process.env.BUZZ_PAIRING_CODE;
  const nonInteractive = cliArg !== null ? cliArg : (envVal !== undefined && envVal.trim() !== '' ? envVal : null);

  if (nonInteractive !== null) {
    const code = normalizeCode(nonInteractive);
    if (!isValidCode(code)) {
      console.error('Mã ghép nối không hợp lệ. Định dạng đúng: BUZZ-XXXX-XXXX (lấy từ Buzz Tool → Tạo mã mới).');
      process.exit(1);
    }
    return code;
  }

  if (!process.stdin.isTTY) {
    if (existingCode && isValidCode(existingCode)) return existingCode;
    console.error('Chưa có mã ghép nối. Chạy lại với tham số --code BUZZ-XXXX-XXXX (hoặc biến môi trường BUZZ_PAIRING_CODE).');
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('');
    console.log(`=== Cài đặt Buzz Tool MCP cho ${clientLabel} ===`);
    console.log('Lấy Mã ghép nối trong extension Chrome Buzz Tool → trang Kết nối MCP.');
    while (true) {
      const promptText = existingCode
        ? `Nhập Mã ghép nối (Enter để giữ mã cũ ${existingCode}): `
        : 'Nhập Mã ghép nối (vd. BUZZ-ABCD-EFGH): ';
      const answer = await rl.question(promptText);
      const trimmed = normalizeCode(answer);
      const candidate = trimmed || existingCode || '';
      if (isValidCode(candidate)) return candidate;
      console.log('Mã không đúng định dạng BUZZ-XXXX-XXXX. Vui lòng thử lại.');
    }
  } finally {
    rl.close();
  }
}

function hasLegacyBuzzEntry(content) {
  if (!content || !content.trim()) return false;
  try {
    const parsed = JSON.parse(content);
    return Boolean(parsed?.mcpServers && Object.prototype.hasOwnProperty.call(parsed.mcpServers, 'buzz-tool'));
  } catch {
    return false;
  }
}

function withCacheBust(url) {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${Date.now()}`;
}

function findClaudeExtensionServer(claudeDir) {
  const root = path.join(claudeDir, 'Claude Extensions');
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root)) {
    const server = path.join(root, entry, 'server', 'index.js');
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, entry, 'manifest.json'), 'utf8'));
      if (manifest.name === 'buzz-tool' && fs.existsSync(server)) return server;
    } catch { /* not a readable extension */ }
  }
  return null;
}

function isExtensionDisabled(claudeDir, extensionServer) {
  const id = path.basename(path.dirname(path.dirname(extensionServer)));
  try {
    const file = path.join(claudeDir, 'Claude Extensions Settings', id + '.json');
    return JSON.parse(fs.readFileSync(file, 'utf8')).isEnabled === false;
  } catch {
    return false;
  }
}

function removeJsonBuzzEntry(content) {
  const parsed = JSON.parse(content);
  delete parsed.mcpServers['buzz-tool'];
  return JSON.stringify(parsed, null, 2) + '\n';
}

async function main() {
  const argv = process.argv.slice(2);
  const client = await resolveClient(argv);
  const clientLabel = client === 'claude' ? 'Claude Desktop' : (client === 'codex' ? 'Codex' : 'Antigravity');

  const home = process.env.BUZZ_INSTALL_HOME || os.homedir();
  const pairingCodeFile = path.join(home, '.buzz-tool', 'pairing-code');

  const configPath = client === 'claude'
    ? resolveClaudeConfigPath(home, process.platform, process.env)
    : client === 'codex'
      ? path.join(home, '.codex', 'config.toml')
      : path.join(home, '.gemini', 'config', 'mcp_config.json');
  const legacyConfigPath = client === 'antigravity'
    ? path.join(home, '.gemini', 'antigravity', 'mcp_config.json')
    : null;

  // An installed .mcpb is updated in place, so Claude Desktop never ends up with two copies.
  const extensionServer = client === 'claude' ? findClaudeExtensionServer(path.dirname(configPath)) : null;
  const targetServer = extensionServer || path.join(home, '.buzz-tool', 'mcp', 'buzz-tool-mcp.mjs');
  const targetDir = path.dirname(targetServer);

  const existingContent = readIfExists(configPath);
  const legacyContent = legacyConfigPath ? readIfExists(legacyConfigPath) : '';
  const sharedCode = readPairingCodeFile(pairingCodeFile);
  const existingCode = sharedCode || (
    client === 'claude'
      ? extractClaudePairingCode(existingContent)
      : client === 'codex'
        ? extractCodexPairingCode(existingContent)
        : (extractAntigravityPairingCode(existingContent) || extractAntigravityPairingCode(legacyContent))
  );

  const pairingCode = await resolvePairingCode(argv, existingCode, clientLabel);
  const command = process.execPath;

  // Validate/prepare updated config before downloading or modifying files.
  const updatedConfig = extensionServer
    ? (hasLegacyBuzzEntry(existingContent) ? removeJsonBuzzEntry(existingContent) : null)
    : client === 'claude'
    ? upsertClaudeJson(existingContent, { command, serverPath: targetServer, pairingCode })
    : client === 'codex'
      ? upsertCodexToml(existingContent, { command, serverPath: targetServer, pairingCode })
      : upsertAntigravityJson(existingContent, { command, serverPath: targetServer, pairingCode });

  const updateLegacy = Boolean(legacyConfigPath && fs.existsSync(legacyConfigPath) && hasLegacyBuzzEntry(legacyContent));
  const updatedLegacy = updateLegacy
    ? upsertAntigravityJson(legacyContent, { command, serverPath: targetServer, pairingCode })
    : null;

  const customBase = (process.env.BUZZ_MCP_BASE_URL || '').trim();
  const baseUrl = (customBase || `https://raw.githubusercontent.com/${DEFAULT_REPO}/main`).replace(/\/+$/, '');

  console.log('Đang tải thông tin phiên bản Buzz Tool MCP...');
  const manifestRes = await fetch(withCacheBust(`${baseUrl}/version.json`), {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!manifestRes.ok) {
    throw new Error(`Không tải được version.json (HTTP ${manifestRes.status}).`);
  }
  const manifest = await manifestRes.json();
  const mcpUrl = typeof manifest?.mcp_url === 'string' ? manifest.mcp_url.trim() : '';
  const expectedSha = typeof manifest?.mcp_sha256 === 'string' ? manifest.mcp_sha256.trim().toLowerCase() : '';
  const urlValid = customBase ? /^https?:\/\//i.test(mcpUrl) : /^https:\/\//i.test(mcpUrl);
  if (!urlValid || !SHA256_RE.test(expectedSha)) {
    throw new Error('Metadata version.json không hợp lệ (thiếu mcp_url hoặc mcp_sha256).');
  }

  console.log('Đang tải buzz-tool-mcp.mjs...');
  const mcpRes = await fetch(withCacheBust(mcpUrl), {
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  });
  if (!mcpRes.ok) {
    throw new Error(`Không tải được buzz-tool-mcp.mjs (HTTP ${mcpRes.status}).`);
  }
  const buf = Buffer.from(await mcpRes.arrayBuffer());
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== expectedSha) {
    throw new Error('Kiểm tra SHA-256 thất bại — file tải về không khớp version.json. Đã hủy cài đặt.');
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const tmpPath = `${targetServer}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, buf, { mode: 0o755 });
    try {
      fs.renameSync(tmpPath, targetServer);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
        fs.copyFileSync(tmpPath, targetServer);
        fs.chmodSync(targetServer, 0o755);
      } else {
        throw renameErr;
      }
    }
  } finally {
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore cleanup error */ }
  }

  writePairingCodeFile(pairingCodeFile, pairingCode, collectConfiguredCodes(home));
  if (extensionServer) fs.writeFileSync(`${pairingCodeFile}.supersede-claude`, '');

  const updatedPaths = [];
  if (updatedConfig !== null) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, updatedConfig, 'utf8');
    updatedPaths.push(configPath);
  }

  if (updateLegacy && updatedLegacy !== null) {
    fs.writeFileSync(legacyConfigPath, updatedLegacy, 'utf8');
    updatedPaths.push(legacyConfigPath);
  }

  console.log('');
  console.log(`Đã cài Buzz Tool MCP cho ${clientLabel}!`);
  console.log(`- Server: ${targetServer}`);
  console.log(`- Mã dùng chung: ${pairingCodeFile}`);
  for (const p of updatedPaths) console.log(`- Cấu hình: ${p}`);
  console.log(`- Node: ${command}`);
  console.log('');
  console.log(`Bước tiếp theo: Khởi động lại ${clientLabel} để nhận tool Buzz Tool.`);
  if (extensionServer && isExtensionDisabled(path.dirname(configPath), extensionServer)) {
    console.log('Lưu ý: extension Buzz Tool đang bị tắt. Bật lại trong Claude Desktop → Settings → Extensions.');
  }
}

main().catch((err) => {
  console.error(`Lỗi cài đặt: ${err.message}`);
  process.exit(1);
});
