import { describe, expect, it } from 'vitest';
import { navigationSection, numberNeedsAttention } from './navigation';

describe('navigationSection', () => {
  it.each([
    ['/inbox', 'conversations'], ['/inbox/507f1f77bcf86cd799439011?draft=1', 'conversations'], ['/calls', 'conversations'],
    ['/follow-ups', 'follow-ups'], ['/companies?page=2', 'companies'], ['/individuals', 'individuals'], ['/reports#hours', 'reports'],
    ['/settings', 'settings'], ['/accounts', 'settings'], ['/users', 'settings'], ['/roles', 'settings'],
    ['/emails', 'settings'], ['/audit', 'settings'], ['/profile', null], ['/dashboard', null], ['/', null]
  ])('places %s under %s', (url, section) => { expect(navigationSection(url)).toBe(section); });
});

describe('numberNeedsAttention', () => {
  const connected = { status: 'connected', desiredState: 'connected', isDisabled: false } as const;

  it('flags numbers that stopped working', () => {
    expect(numberNeedsAttention({ ...connected, status: 'disconnected' })).toBe(true);
    expect(numberNeedsAttention({ ...connected, status: 'error' })).toBe(true);
    // The worker clears the desired state when WhatsApp logs a number out.
    expect(numberNeedsAttention({ ...connected, status: 'logged_out', desiredState: 'disconnected' })).toBe(true);
  });

  it('ignores working, starting and deliberately stopped numbers', () => {
    expect(numberNeedsAttention(connected)).toBe(false);
    expect(numberNeedsAttention({ ...connected, status: 'connecting' })).toBe(false);
    expect(numberNeedsAttention({ ...connected, status: 'disconnected', desiredState: 'disconnected' })).toBe(false);
    expect(numberNeedsAttention({ ...connected, status: 'error', isDisabled: true })).toBe(false);
  });
});
