#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadEnv } from './env.js';

export function resolveWandbPython(rootDir = process.cwd()) {
  const localVenvPy = path.resolve(rootDir, '.venv-wandb', 'bin', 'python');
  if (fs.existsSync(localVenvPy)) {
    return localVenvPy;
  }
  return process.env.WANDB_PYTHON || 'python3';
}

export function uploadToWandb({
  outDir,
  project = null,
  entity = null,
  runName = null,
  tags = '',
  group = null,
}) {
  const pythonBin = resolveWandbPython();
  const pyArgs = ['bench/wandb_logger.py', '--dir', outDir];
  if (project) pyArgs.push('--project', project);
  if (entity) pyArgs.push('--entity', entity);
  if (runName) pyArgs.push('--run-name', runName);
  if (tags) pyArgs.push('--tags', tags);
  if (group) pyArgs.push('--group', group);

  const res = spawnSync(pythonBin, pyArgs, {
    env: process.env,
    encoding: 'utf8',
  });

  const combinedOut = `${res.stdout || ''}\n${res.stderr || ''}`;
  const urlLine = combinedOut.split('\n').find((l) => l.startsWith('WANDB_RUN_URL='));
  const runUrl = urlLine ? urlLine.slice('WANDB_RUN_URL='.length).trim() : '';

  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    runUrl,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const pythonBin = resolveWandbPython();
  const res = spawnSync(pythonBin, ['bench/wandb_logger.py', ...process.argv.slice(2)], {
    env: process.env,
    stdio: 'inherit',
  });
  process.exit(res.status ?? 1);
}
