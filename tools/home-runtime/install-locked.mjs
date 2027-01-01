// npm verifies the local API archive in vendor/ against package-lock.json.
// This kit does not need access to another project's source or registry.
import { spawnSync } from 'node:child_process';
const install = spawnSync('npm', [
  'ci', '--prefix', 'tools/home-runtime', '--ignore-scripts', '--no-bin-links',
  '--fetch-retries=5', '--fetch-retry-factor=2',
], { stdio: 'inherit', env: { npm_config_fetch_retry_mintimeout: '1000', ...process.env } });
if (install.error) throw install.error;
process.exitCode = install.status ?? 1;
