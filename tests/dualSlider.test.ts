import { describe, expect, it } from 'vitest';
import {
  applyDualSliderDragStep,
  type DualSliderDragState
} from '@renderer/components/DualRangeSlider';

describe('applyDualSliderDragStep', () => {
  it('applies normal drag vs Shift 10x fine-tuning for uint16 and float', () => {
    // uint16: span = 1000, trackWidth = 200px => 1px = 5 units normal, 0.5 units with Shift
    const startUint16: DualSliderDragState = {
      target: 'min',
      accumMin: 100,
      accumMax: 600
    };

    const normalStep = applyDualSliderDragStep(startUint16, 10, 200, 0, 1000, false, false);
    expect(normalStep.accumMin).toBeCloseTo(150, 8);
    expect(normalStep.outMin).toBe(150);
    expect(normalStep.outMax).toBe(600);

    const shiftStep = applyDualSliderDragStep(startUint16, 10, 200, 0, 1000, true, false);
    expect(shiftStep.accumMin).toBeCloseTo(105, 8);
    expect(shiftStep.outMin).toBe(105);
    expect(shiftStep.outMax).toBe(600);

    // float with negative bounds: span = 2, trackWidth = 200px => 10px = 0.1 normal, 0.01 with Shift
    const startFloat: DualSliderDragState = {
      target: 'max',
      accumMin: -0.5,
      accumMax: 0.2
    };

    const floatNormal = applyDualSliderDragStep(startFloat, 10, 200, -1, 1, false, true);
    expect(floatNormal.outMin).toBeCloseTo(-0.5, 8);
    expect(floatNormal.outMax).toBeCloseTo(0.3, 8);

    const floatShift = applyDualSliderDragStep(startFloat, 10, 200, -1, 1, true, true);
    expect(floatShift.outMin).toBeCloseTo(-0.5, 8);
    expect(floatShift.outMax).toBeCloseTo(0.21, 8);
  });

  it('produces zero position jump when pressing and releasing Shift mid-drag', () => {
    // span = 1000, trackWidth = 200px => 1px = 5 units (normal), 0.5 units (Shift)
    let state: DualSliderDragState = {
      target: 'min',
      accumMin: 100,
      accumMax: 800
    };

    // Step 1: normal drag +20px => +100 -> 200
    const s1 = applyDualSliderDragStep(state, 20, 200, 0, 1000, false, false);
    expect(s1.outMin).toBe(200);
    state = { target: s1.target, accumMin: s1.accumMin, accumMax: s1.accumMax };

    // Step 2: user presses Shift mid-drag, moves +2px => +1 unit (10% of 10), NO jump back or forward
    const s2 = applyDualSliderDragStep(state, 2, 200, 0, 1000, true, false);
    expect(s2.accumMin).toBeCloseTo(201, 8);
    expect(s2.outMin).toBe(201);
    state = { target: s2.target, accumMin: s2.accumMin, accumMax: s2.accumMax };

    // Step 3: sub-integer Shift steps (+1px => +0.5, +1px => +0.5) accumulate smoothly without stalling
    const s3 = applyDualSliderDragStep(state, 1, 200, 0, 1000, true, false);
    expect(s3.accumMin).toBeCloseTo(201.5, 8);
    expect(s3.outMin).toBe(202);
    state = { target: s3.target, accumMin: s3.accumMin, accumMax: s3.accumMax };

    const s4 = applyDualSliderDragStep(state, 1, 200, 0, 1000, true, false);
    expect(s4.accumMin).toBeCloseTo(202, 8);
    expect(s4.outMin).toBe(202);
    state = { target: s4.target, accumMin: s4.accumMin, accumMax: s4.accumMax };

    // Step 4: user releases Shift mid-drag, moves +4px => +20 units from 202 -> 222, NO jump
    const s5 = applyDualSliderDragStep(state, 4, 200, 0, 1000, false, false);
    expect(s5.accumMin).toBeCloseTo(222, 8);
    expect(s5.outMin).toBe(222);
  });

  it('preserves window width when dragging window target and clamps without compressing at bounds', () => {
    const startWindow: DualSliderDragState = {
      target: 'window',
      accumMin: 200,
      accumMax: 350
    };

    // Normal shift right by +20px (span=1000, width=200 => +100): [300, 450]
    const mid = applyDualSliderDragStep(startWindow, 20, 200, 0, 1000, false, false);
    expect(mid.outMin).toBe(300);
    expect(mid.outMax).toBe(450);
    expect(mid.outMax - mid.outMin).toBe(150);

    // Overshoot right boundary (+200px => +1000): stops at [850, 1000], width stays 150
    const rightBound = applyDualSliderDragStep(mid, 200, 200, 0, 1000, false, false);
    expect(rightBound.accumMin).toBe(850);
    expect(rightBound.accumMax).toBe(1000);
    expect(rightBound.outMin).toBe(850);
    expect(rightBound.outMax).toBe(1000);
    expect(rightBound.outMax - rightBound.outMin).toBe(150);

    // Overshoot left boundary (-300px => -1500): stops at [0, 150], width stays 150
    const leftBound = applyDualSliderDragStep(rightBound, -300, 200, 0, 1000, false, false);
    expect(leftBound.accumMin).toBe(0);
    expect(leftBound.accumMax).toBe(150);
    expect(leftBound.outMin).toBe(0);
    expect(leftBound.outMax).toBe(150);
    expect(leftBound.outMax - leftBound.outMin).toBe(150);

    // Sub-pixel / float precision stability for uint16 window rounding
    const noisyState: DualSliderDragState = {
      target: 'window',
      accumMin: 100.49999999999999,
      accumMax: 150.50000000000001
    };
    const roundedWindow = applyDualSliderDragStep(noisyState, 0, 200, 0, 1000, false, false);
    expect(roundedWindow.outMax - roundedWindow.outMin).toBe(50);
  });

  it('decouples pending-overlap smoothly left->min and right->max without getting stuck', () => {
    const overlapped: DualSliderDragState = {
      target: 'pending-overlap',
      accumMin: 500,
      accumMax: 500
    };

    // Zero delta leaves target pending-overlap
    const idle = applyDualSliderDragStep(overlapped, 0, 200, 0, 1000, false, false);
    expect(idle.target).toBe('pending-overlap');
    expect(idle.outMin).toBe(500);
    expect(idle.outMax).toBe(500);

    // Dragging left switches to 'min' and expands downward
    const dragLeft = applyDualSliderDragStep(overlapped, -10, 200, 0, 1000, false, false);
    expect(dragLeft.target).toBe('min');
    expect(dragLeft.outMin).toBe(450);
    expect(dragLeft.outMax).toBe(500);

    // Dragging right switches to 'max' and expands upward
    const dragRight = applyDualSliderDragStep(overlapped, 10, 200, 0, 1000, false, false);
    expect(dragRight.target).toBe('max');
    expect(dragRight.outMin).toBe(500);
    expect(dragRight.outMax).toBe(550);

    // Overlapped at trackMin (0): dragging left still switches gracefully without error,
    // and dragging right expands 'max'
    const atTrackMin: DualSliderDragState = {
      target: 'pending-overlap',
      accumMin: 0,
      accumMax: 0
    };
    const rightFromZero = applyDualSliderDragStep(atTrackMin, 10, 200, 0, 1000, false, false);
    expect(rightFromZero.target).toBe('max');
    expect(rightFromZero.outMin).toBe(0);
    expect(rightFromZero.outMax).toBe(50);

    // Overlapped at trackMax (1000): dragging right switches to 'min' and stays clamped at 1000,
    // while dragging left switches to 'min' and expands downward
    const atTrackMax: DualSliderDragState = {
      target: 'pending-overlap',
      accumMin: 1000,
      accumMax: 1000
    };
    const leftFromMax = applyDualSliderDragStep(atTrackMax, -10, 200, 0, 1000, false, false);
    expect(leftFromMax.target).toBe('min');
    expect(leftFromMax.outMin).toBe(950);
    expect(leftFromMax.outMax).toBe(1000);
  });

  it('clamps min/max handles against each other and track bounds', () => {
    const state: DualSliderDragState = {
      target: 'min',
      accumMin: 400,
      accumMax: 500
    };

    const pastMax = applyDualSliderDragStep(state, 100, 200, 0, 1000, false, false);
    expect(pastMax.outMin).toBe(500);
    expect(pastMax.outMax).toBe(500);

    const pastMinBound = applyDualSliderDragStep(state, -200, 200, 100, 1000, false, false);
    expect(pastMinBound.outMin).toBe(100);
    expect(pastMinBound.outMax).toBe(500);
  });
});
