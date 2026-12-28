import { describe, expect, it } from 'vitest';
import { slide, under } from '../src/ui/touch';

const box = (left: number, top: number, w = 80, hgt = 100) => ({ left, top, right: left + w, bottom: top + hgt });

describe('touch controls', () => {
  const pads = [['brake', box(100, 100)], ['throttle', box(190, 100)]] as const;

  it('presses the pad under a thumb, or both when it rests between them', () => {
    expect(under(140, 150, pads)).toEqual(['brake']);
    expect(under(240, 150, pads)).toEqual(['throttle']);
    expect(under(185, 150, pads)).toEqual(['brake', 'throttle']);
    expect(under(140, 20, pads)).toEqual([]);
  });
  it('steers by how far the thumb has slid, up to full lock', () => {
    expect(slide(100, 100).steer).toBe(0);
    expect(slide(100, 130).steer).toBeGreaterThan(0.3);
    expect(slide(100, 70).steer).toBeCloseTo(-slide(100, 130).steer);
    expect(slide(100, 400).steer).toBe(1);
  });
  it('answers at once when a thumb that went too far comes back', () => {
    const far = slide(100, 300);
    expect(slide(far.from, 280).steer).toBeLessThan(0.7);
  });
});
