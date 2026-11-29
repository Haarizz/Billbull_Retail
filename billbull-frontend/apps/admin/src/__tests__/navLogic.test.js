import { describe, expect, it } from 'vitest';
import { activeItem, fuzzyMatch, visibleNav } from '../layout/nav';
import { hasRole } from '../auth/roles';

describe('activeItem', () => {
  it('matches the dashboard only on the root path', () => {
    expect(activeItem('/').label).toBe('Dashboard');
    expect(activeItem('/tenants').label).toBe('Clients');
  });

  it('keeps the parent page active on nested routes', () => {
    expect(activeItem('/tenants/12/health').label).toBe('Clients');
    expect(activeItem('/errors/77').label).toBe('Error logs');
  });

  it('prefers the longest matching route', () => {
    expect(activeItem('/errors/guide').label).toBe('Error guide');
  });

  it('does not treat a shared prefix as a parent', () => {
    expect(activeItem('/tenantsX')).toBeNull();
  });
});

describe('fuzzyMatch', () => {
  it('matches every word in any field, ignoring case', () => {
    expect(fuzzyMatch('royal tools', 'Royal Tools LLC', 'royaltools')).toBe(true);
    expect(fuzzyMatch('ROYAL', null, 'royaltools')).toBe(true);
    expect(fuzzyMatch('royal gifts', 'Royal Tools LLC')).toBe(false);
  });

  it('treats a blank query as a match', () => {
    expect(fuzzyMatch('   ', 'anything')).toBe(true);
  });
});

describe('visibleNav', () => {
  const labels = (role) => visibleNav({ role }, hasRole).flatMap((g) => g.items.map((i) => i.label));

  it('hides operator and owner pages from a viewer', () => {
    expect(labels('VIEWER')).not.toContain('Database console');
    expect(labels('VIEWER')).not.toContain('Platform users');
  });

  it('shows everything to an owner', () => {
    expect(labels('OWNER')).toEqual(expect.arrayContaining(['Database console', 'Platform users', 'Dashboard']));
  });
});
