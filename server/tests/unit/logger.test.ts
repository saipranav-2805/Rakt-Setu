import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('Unit: structured logger', () => {
  it('writes one JSON object per line, with personal data and secrets removed', () => {
    const script = `
      import { logger } from './src/utils/logger.ts';
      logger.info('Calling +919876543210', { route: 'GET /x', token: 'secret-token', phone: '+919876543210' });
      logger.error('Failed', new Error('no answer from +919876543210'));
    `;
    const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      env: { ...process.env, NODE_ENV: 'production', LOG_LEVEL: 'info' },
      encoding: 'utf8'
    });
    expect(run.stderr).toBe('');
    const [info, error] = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
    expect(info).toMatchObject({ level: 'info', route: 'GET /x', token: '[REDACTED]' });
    expect(info.time).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(error).toMatchObject({ level: 'error', msg: 'Failed', error: { name: 'Error' } });
    expect(run.stdout).not.toContain('9876543210');
    expect(run.stdout).not.toContain('secret-token');
  });
});
