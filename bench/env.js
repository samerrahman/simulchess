import fs from 'node:fs';
import path from 'node:path';

function parseEnvContent(content) {
  const parsed = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) parsed[key] = val;
  }
  return parsed;
}

export function loadEnv(rootDir = process.cwd()) {
  const preExistingKeys = new Set(Object.keys(process.env));
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    const parsed = parseEnvContent(fs.readFileSync(filePath, 'utf8'));
    for (const [key, val] of Object.entries(parsed)) {
      if (!preExistingKeys.has(key)) {
        process.env[key] = val;
      }
    }
  }
}
