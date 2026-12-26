import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('service runtime log layout', () => {
  it('lets all runtime logs expand without an internal scrollbar or clipping', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    const rule = css.match(/\.service-log-list\s*\{([^}]+)\}/)?.[1];
    expect(rule).toBeDefined();
    expect(rule).not.toMatch(/max-height\s*:/);
    expect(rule).not.toMatch(/overflow(?:-y)?\s*:\s*(auto|scroll|hidden|clip)/);
  });
});
