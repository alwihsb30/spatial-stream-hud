import { describe, expect, it } from 'vitest';
import {
  evaluateMathExpression,
  evaluateParametricPointCloud,
  HOLOGRAM_STAGE_MAX_RADIUS,
  MATH_AST_MAX_NODES,
  MATH_EXPR_MAX_LENGTH,
  MATH_MAX_RECURSION_DEPTH,
  MATH_VALUE_CLAMP_LIMIT,
  parseMathExpression,
  SafeMathExpressionError
} from '../gl/hologram-math';
import { HOLOGRAM_PRESET_REGISTRY } from '../gl/hologram-generators';

describe('safe whitelist recursive-descent math expression parser', () => {
  it('evaluates valid arithmetic, operator precedence, unary powers, constants, variables, and whitelisted functions', () => {
    expect(evaluateMathExpression('2 + 3 * 4')).toBe(14);
    expect(evaluateMathExpression('(2 + 3) * 4')).toBe(20);
    expect(evaluateMathExpression('10 - 3 - 2')).toBe(5);
    expect(evaluateMathExpression('2 ^ 3 ^ 2')).toBe(512);
    expect(evaluateMathExpression('-2 ^ 2')).toBe(-4);
    expect(evaluateMathExpression('(-2) ^ 2')).toBe(4);
    expect(evaluateMathExpression('2 ^ -3')).toBeCloseTo(0.125, 6);
    expect(evaluateMathExpression('pi * 2')).toBeCloseTo(Math.PI * 2, 6);
    expect(evaluateMathExpression('log(e ^ 3)')).toBeCloseTo(3, 6);

    expect(
      evaluateMathExpression('sin(u) + cos(v) + abs(-t) + sqrt(16)', {
        u: Math.PI / 2,
        v: 0,
        t: 2.5
      })
    ).toBeCloseTo(8.5, 6);

    expect(
      evaluateMathExpression('pow(2, 5) + min(9, 4) + max(-3, 7) + floor(3.9) + ceil(1.1)')
    ).toBe(32 + 4 + 7 + 3 + 2);

    expect(evaluateMathExpression('tan(0.25) + exp(1)')).toBeCloseTo(
      Math.tan(0.25) + Math.E,
      5
    );
  });

  it('strictly rejects JS injection, prototype traversal, unknown identifiers, and wrong arity', () => {
    const hostileExpressions = [
      'eval("1+1")',
      'new Function("return 1")()',
      'constructor',
      '__proto__',
      'prototype',
      'toString()',
      'valueOf()',
      'window.alert(1)',
      'globalThis',
      'process.exit(1)',
      'Math.sin(u)',
      '1.constructor',
      'u["toString"]',
      'alert(1)',
      'sin(u, v)',
      'pow(2)',
      'min(1)',
      'max(1, 2, 3)',
      'u = 5',
      'u; v',
      '`${u}`',
      '"" + u',
      ''
    ];

    for (const expr of hostileExpressions) {
      expect(() => parseMathExpression(expr), `Expected rejection for: ${expr}`).toThrow(
        SafeMathExpressionError
      );
    }
  });

  it('clamps NaN, Infinity, division-by-zero, and out-of-domain math cleanly to finite values', () => {
    expect(evaluateMathExpression('1 / 0')).toBe(0);
    expect(evaluateMathExpression('sqrt(-25)')).toBe(0);
    expect(evaluateMathExpression('log(0)')).toBe(0);
    expect(evaluateMathExpression('log(-10)')).toBe(0);
    expect(evaluateMathExpression('(-4) ^ 0.5')).toBe(0);
    expect(evaluateMathExpression('pow(-4, 0.5)')).toBe(0);

    const hugeExp = evaluateMathExpression('exp(500)');
    expect(Number.isFinite(hugeExp)).toBe(true);
    expect(Math.abs(hugeExp)).toBeLessThanOrEqual(MATH_VALUE_CLAMP_LIMIT);

    const hugePow = evaluateMathExpression('10 ^ 50');
    expect(Number.isFinite(hugePow)).toBe(true);
    expect(Math.abs(hugePow)).toBeLessThanOrEqual(MATH_VALUE_CLAMP_LIMIT);
  });

  it('enforces maximum expression length, AST node count, and recursion nesting limits', () => {
    const tooLong = 'u + '.repeat(MATH_EXPR_MAX_LENGTH) + 'u';
    expect(() => parseMathExpression(tooLong)).toThrow(SafeMathExpressionError);

    // Exceed AST node budget while staying under char length limit
    const tooManyNodes = Array.from({ length: MATH_AST_MAX_NODES }, () => 'u').join('+');
    expect(tooManyNodes.length).toBeLessThanOrEqual(MATH_EXPR_MAX_LENGTH);
    expect(() => parseMathExpression(tooManyNodes)).toThrow(SafeMathExpressionError);

    // Exceed parenthesis recursion depth
    const deepNest =
      '('.repeat(MATH_MAX_RECURSION_DEPTH + 4) +
      'u' +
      ')'.repeat(MATH_MAX_RECURSION_DEPTH + 4);
    expect(() => parseMathExpression(deepNest)).toThrow(SafeMathExpressionError);
  });

  it('evaluates parametric presets into exact centered finite point clouds bounded inside stage radius', () => {
    const parametricPresets = ['dna', 'mobius', 'torus_knot'] as const;
    const count = 2048;

    for (const id of parametricPresets) {
      const spec = HOLOGRAM_PRESET_REGISTRY[id].request.parametric!;
      const { positions, layers } = evaluateParametricPointCloud(spec, count);

      expect(positions.length).toBe(count * 3);
      expect(layers.length).toBe(count);

      let maxR = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      for (let i = 0; i < count; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        expect(Number.isFinite(z)).toBe(true);
        expect(Number.isFinite(layers[i])).toBe(true);
        const r = Math.hypot(x, y, z);
        if (r > maxR) maxR = r;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }

      expect(maxR).toBeGreaterThan(0.5);
      expect(maxR).toBeLessThanOrEqual(HOLOGRAM_STAGE_MAX_RADIUS + 1e-4);
      expect(Math.abs((minX + maxX) * 0.5)).toBeLessThan(0.05);
    }
  });
});
