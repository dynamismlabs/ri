import { describe, expect, it } from 'vitest';
import { HOME_COLORS, homeColor, homeColorInput, homeColorLabel, spaceColor } from './home-color';

describe('home colors', () => {
  it('keeps palette colors, lowercase, and nothing else', () => {
    expect(homeColor('#4F7CF0')).toBe('#4f7cf0');
    for (const value of ['#123456', 'blue', '', null, undefined, 7]) expect(homeColor(value)).toBeNull();
    expect(homeColorInput.parse('#E8664F')).toBe('#e8664f');
    expect(homeColorInput.parse(null)).toBeNull();
    expect(homeColorInput.safeParse('#123456').success).toBe(false);
  });

  it("shows this person's pick, then the Home's own, then the plain mark", () => {
    expect(spaceColor('#2fb67c', '#e8664f')).toBe('#2fb67c');
    expect(spaceColor(null, '#E8664F')).toBe('#e8664f');
    expect(spaceColor(undefined, undefined)).toBeNull();
    // A stored value that left the palette falls through, never draws.
    expect(spaceColor('#000000', '#e8664f')).toBe('#e8664f');
  });

  it('names a color for labels read aloud', () => {
    expect(homeColorLabel('#4F7CF0')).toBe('Blue');
    expect(homeColorLabel(null)).toBeNull();
    expect(HOME_COLORS.every((c) => homeColorLabel(c.hex) === c.label)).toBe(true);
  });
});
