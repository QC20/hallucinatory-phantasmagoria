#!/usr/bin/env node
/*
 * Runs every test/*.test.js with Node's built-in test runner.
 *
 * `node --test test/` behaves differently from one Node release to the next (directory
 * arguments, globs, Windows shells), so the files are listed explicitly here instead.
 */
import { readdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const dir = new URL('../test/', import.meta.url)
const files = (await readdir(dir))
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => fileURLToPath(new URL(name, dir)))

if (!files.length) {
  console.error('No test files found in test/')
  process.exit(1)
}
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
process.exit(result.status ?? 1)
