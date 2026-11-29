import { describe, expect, it } from 'vitest';
import { adviceFor, humanAction, setupSteps } from '../ui/plain';

describe('humanAction', () => {
  it('turns action codes into words', () => {
    expect(humanAction('TENANT_STATUS_CHANGED')).toBe('Client status changed');
    expect(humanAction('LOGIN_FAILED')).toBe('Login failed');
  });
});

describe('adviceFor', () => {
  it('sends an unconnected client to server setup', () => {
    const a = adviceFor({ kind: 'HEALTH', message: 'Never checked — set up the agent', tenantId: 3 });
    expect(a.to).toBe('/tenants/3/provisioning');
    expect(a.detail).toMatch(/not connected/);
  });

  it('links each kind to the page that explains it', () => {
    expect(adviceFor({ kind: 'BACKUP', message: 'x', tenantId: 1 }).to).toBe('/tenants/1/backups');
    expect(adviceFor({ kind: 'ERRORS', message: 'x', tenantId: 1 }).to).toBe('/tenants/1/errors');
    expect(adviceFor({ kind: 'HEALTH', message: 'Health is DOWN: refused', tenantId: 1 }).detail).toBe('Health is “down”: refused');
    expect(adviceFor({ kind: 'NEW_KIND', message: 'x', tenantId: 1 }).to).toBe('/tenants/1/overview');
  });
});

describe('setupSteps', () => {
  const live = { status: 'ACTIVE', healthStatus: 'UP', planCode: 'P' };
  const backup = { lastSuccessAt: '2026-01-01T00:00:00Z' };
  const done = (t, b) => setupSteps(t, b).filter((s) => s.done).map((s) => s.key);

  it('is empty once the required steps are done, with or without a plan', () => {
    expect(setupSteps(live, backup)).toEqual([]);
    expect(setupSteps({ ...live, planCode: null }, backup)).toEqual([]);
  });

  it('shows what a new client still needs', () => {
    expect(done({ status: 'ONBOARDING', healthStatus: null }, null)).toEqual([]);
    expect(done({ status: 'ONBOARDING', healthStatus: 'UP', planCode: 'P' }, null)).toEqual(['server', 'plan']);
  });

  it('does not call a live client that is down "not connected"', () => {
    expect(done({ ...live, healthStatus: 'DOWN' }, null)).toEqual(['server', 'plan', 'live']);
  });

  it('ignores archived clients', () => {
    expect(setupSteps({ status: 'ARCHIVED' }, null)).toEqual([]);
  });
});
