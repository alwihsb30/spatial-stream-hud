import type { HologramParametricSpec } from '../types/protocol';

/**
 * Pure whitelist recursive-descent mathematical expression parser & evaluator.
 * Strictly ZERO `eval`, ZERO `new Function`, ZERO dynamic property lookup,
 * ZERO prototype access. Designed to execute safely inside a dedicated Web Worker.
 */

export const MATH_EXPR_MAX_LENGTH = 320;
export const MATH_AST_MAX_NODES = 128;
export const MATH_MAX_RECURSION_DEPTH = 16;
export const MATH_VALUE_CLAMP_LIMIT = 1e4;
export const HOLOGRAM_STAGE_MAX_RADIUS = 1.44;

const ALLOWED_CONSTANTS: Record<string, number> = Object.freeze({
  pi: Math.PI,
  e: Math.E
});

const ALLOWED_VARIABLES = new Set<string>(['u', 'v', 't']);

const UNARY_FUNCTIONS = new Set<string>([
  'sin',
  'cos',
  'tan',
  'abs',
  'sqrt',
  'exp',
  'log',
  'floor',
  'ceil'
]);

const BINARY_FUNCTIONS = new Set<string>(['pow', 'min', 'max']);

type TokenKind = 'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF';

interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

export type MathExprNode =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: 'u' | 'v' | 't' }
  | { kind: 'unary'; op: '+' | '-'; operand: MathExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: MathExprNode; right: MathExprNode }
  | { kind: 'call1'; fn: string; arg: MathExprNode }
  | { kind: 'call2'; fn: string; arg0: MathExprNode; arg1: MathExprNode };

export interface CompiledMathExpr {
  source: string;
  ast: MathExprNode;
  nodeCount: number;
}

export interface MathEvalContext {
  u: number;
  v: number;
  t: number;
}

export class SafeMathExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafeMathExpressionError';
  }
}

export function clampFiniteMathValue(val: number): number {
  if (!Number.isFinite(val)) return 0;
  if (val > MATH_VALUE_CLAMP_LIMIT) return MATH_VALUE_CLAMP_LIMIT;
  if (val < -MATH_VALUE_CLAMP_LIMIT) return -MATH_VALUE_CLAMP_LIMIT;
  return val;
}

function tokenizeMathExpression(raw: string): Token[] {
  if (typeof raw !== 'string') {
    throw new SafeMathExpressionError('Expression must be a string.');
  }
  const src = raw.trim();
  if (!src) {
    throw new SafeMathExpressionError('Expression cannot be empty.');
  }
  if (src.length > MATH_EXPR_MAX_LENGTH) {
    throw new SafeMathExpressionError(
      `Expression exceeds maximum length (${MATH_EXPR_MAX_LENGTH} chars).`
    );
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      const start = i;
      let sawDot = false;
      while (i < src.length) {
        const c = src[i];
        if (c >= '0' && c <= '9') {
          i++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          i++;
        } else {
          break;
        }
      }
      // Optional scientific notation exponent (e.g. 1e-3, 2.5E+2)
      if (i < src.length && (src[i] === 'e' || src[i] === 'E')) {
        const nextCh = src[i + 1];
        const nextAfterSign = src[i + 2];
        const hasSignedDigits =
          (nextCh === '+' || nextCh === '-') &&
          nextAfterSign !== undefined &&
          nextAfterSign >= '0' &&
          nextAfterSign <= '9';
        const hasUnsignedDigits = nextCh !== undefined && nextCh >= '0' && nextCh <= '9';
        if (hasSignedDigits || hasUnsignedDigits) {
          i++; // consume e/E
          if (src[i] === '+' || src[i] === '-') i++;
          while (i < src.length && src[i] >= '0' && src[i] <= '9') {
            i++;
          }
        }
      }
      const numStr = src.slice(start, i);
      // Reject stray trailing dot or malformed identifier immediately following number with dot (e.g. 1.constructor)
      if (i < src.length && src[i] === '.') {
        throw new SafeMathExpressionError(`Invalid token near position ${i}.`);
      }
      const parsedNum = Number(numStr);
      if (!Number.isFinite(parsedNum)) {
        throw new SafeMathExpressionError(`Invalid numeric literal "${numStr}".`);
      }
      tokens.push({ kind: 'NUMBER', value: numStr, pos: start });
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      const start = i;
      while (i < src.length) {
        const c = src[i];
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          i++;
        } else {
          break;
        }
      }
      const ident = src.slice(start, i).toLowerCase();
      tokens.push({ kind: 'IDENT', value: ident, pos: start });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ kind: 'OP', value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ kind: 'COMMA', value: ch, pos: i });
      i++;
      continue;
    }

    throw new SafeMathExpressionError(
      `Disallowed character "${ch}" at position ${i}.`
    );
  }

  tokens.push({ kind: 'EOF', value: '', pos: src.length });
  return tokens;
}

class RecursiveDescentMathParser {
  private readonly tokens: Token[];
  private cursor = 0;
  private nodeCount = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.cursor] ?? { kind: 'EOF', value: '', pos: 0 };
  }

  private consume(): Token {
    const tok = this.peek();
    if (this.cursor < this.tokens.length - 1) {
      this.cursor++;
    }
    return tok;
  }

  private allocNode<T extends MathExprNode>(node: T): T {
    this.nodeCount++;
    if (this.nodeCount > MATH_AST_MAX_NODES) {
      throw new SafeMathExpressionError(
        `Expression exceeds maximum AST node budget (${MATH_AST_MAX_NODES}).`
      );
    }
    return node;
  }

  public parse(): { ast: MathExprNode; nodeCount: number } {
    const ast = this.parseAdditive(0);
    const tail = this.peek();
    if (tail.kind !== 'EOF') {
      throw new SafeMathExpressionError(
        `Unexpected token "${tail.value}" at position ${tail.pos}.`
      );
    }
    return { ast, nodeCount: this.nodeCount };
  }

  private parseAdditive(depth: number): MathExprNode {
    if (depth > MATH_MAX_RECURSION_DEPTH) {
      throw new SafeMathExpressionError(
        `Expression exceeds maximum nesting depth (${MATH_MAX_RECURSION_DEPTH}).`
      );
    }
    let left = this.parseMultiplicative(depth);
    while (this.peek().kind === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value as '+' | '-';
      const right = this.parseMultiplicative(depth);
      left = this.allocNode({ kind: 'binary', op, left, right });
    }
    return left;
  }

  private parseMultiplicative(depth: number): MathExprNode {
    let left = this.parseUnary(depth);
    while (this.peek().kind === 'OP' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value as '*' | '/';
      const right = this.parseUnary(depth);
      left = this.allocNode({ kind: 'binary', op, left, right });
    }
    return left;
  }

  private parseUnary(depth: number): MathExprNode {
    if (depth > MATH_MAX_RECURSION_DEPTH) {
      throw new SafeMathExpressionError(
        `Expression exceeds maximum nesting depth (${MATH_MAX_RECURSION_DEPTH}).`
      );
    }
    const tok = this.peek();
    if (tok.kind === 'OP' && (tok.value === '+' || tok.value === '-')) {
      const op = this.consume().value as '+' | '-';
      const operand = this.parseUnary(depth + 1);
      return this.allocNode({ kind: 'unary', op, operand });
    }
    return this.parsePower(depth);
  }

  private parsePower(depth: number): MathExprNode {
    const left = this.parsePrimary(depth);
    if (this.peek().kind === 'OP' && this.peek().value === '^') {
      this.consume();
      // Right-associative power; allows signed exponents like 2^-3 and respects -2^2 = -(2^2)
      const right = this.parseUnary(depth + 1);
      return this.allocNode({ kind: 'binary', op: '^', left, right });
    }
    return left;
  }

  private parsePrimary(depth: number): MathExprNode {
    if (depth > MATH_MAX_RECURSION_DEPTH) {
      throw new SafeMathExpressionError(
        `Expression exceeds maximum nesting depth (${MATH_MAX_RECURSION_DEPTH}).`
      );
    }
    const tok = this.peek();

    if (tok.kind === 'NUMBER') {
      this.consume();
      return this.allocNode({
        kind: 'number',
        value: clampFiniteMathValue(Number(tok.value))
      });
    }

    if (tok.kind === 'LPAREN') {
      this.consume();
      const expr = this.parseAdditive(depth + 1);
      if (this.peek().kind !== 'RPAREN') {
        throw new SafeMathExpressionError(
          `Expected closing ")" near position ${this.peek().pos}.`
        );
      }
      this.consume();
      return expr;
    }

    if (tok.kind === 'IDENT') {
      this.consume();
      const name = tok.value;

      // Function invocation
      if (this.peek().kind === 'LPAREN') {
        this.consume(); // '('
        if (UNARY_FUNCTIONS.has(name)) {
          const arg = this.parseAdditive(depth + 1);
          if (this.peek().kind !== 'RPAREN') {
            throw new SafeMathExpressionError(
              `Function "${name}" expects exactly 1 argument near position ${this.peek().pos}.`
            );
          }
          this.consume();
          return this.allocNode({ kind: 'call1', fn: name, arg });
        }

        if (BINARY_FUNCTIONS.has(name)) {
          const arg0 = this.parseAdditive(depth + 1);
          if (this.peek().kind !== 'COMMA') {
            throw new SafeMathExpressionError(
              `Function "${name}" expects 2 arguments separated by "," near position ${this.peek().pos}.`
            );
          }
          this.consume();
          const arg1 = this.parseAdditive(depth + 1);
          if (this.peek().kind !== 'RPAREN') {
            throw new SafeMathExpressionError(
              `Function "${name}" expects exactly 2 arguments near position ${this.peek().pos}.`
            );
          }
          this.consume();
          return this.allocNode({ kind: 'call2', fn: name, arg0, arg1 });
        }

        throw new SafeMathExpressionError(`Disallowed function "${name}".`);
      }

      // Constant whitelist (strict own-key check)
      if (Object.prototype.hasOwnProperty.call(ALLOWED_CONSTANTS, name)) {
        return this.allocNode({ kind: 'number', value: ALLOWED_CONSTANTS[name] });
      }

      // Variable whitelist
      if (ALLOWED_VARIABLES.has(name)) {
        return this.allocNode({ kind: 'var', name: name as 'u' | 'v' | 't' });
      }

      throw new SafeMathExpressionError(`Disallowed identifier "${name}".`);
    }

    throw new SafeMathExpressionError(
      `Unexpected token "${tok.value || tok.kind}" at position ${tok.pos}.`
    );
  }
}

export function parseMathExpression(expression: string): CompiledMathExpr {
  const tokens = tokenizeMathExpression(expression);
  const parser = new RecursiveDescentMathParser(tokens);
  const { ast, nodeCount } = parser.parse();
  return {
    source: expression.trim(),
    ast,
    nodeCount
  };
}

function evalNode(node: MathExprNode, ctx: MathEvalContext): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var':
      if (node.name === 'u') return ctx.u;
      if (node.name === 'v') return ctx.v;
      return ctx.t;
    case 'unary': {
      const val = evalNode(node.operand, ctx);
      return node.op === '-' ? clampFiniteMathValue(-val) : clampFiniteMathValue(val);
    }
    case 'binary': {
      const a = evalNode(node.left, ctx);
      const b = evalNode(node.right, ctx);
      switch (node.op) {
        case '+':
          return clampFiniteMathValue(a + b);
        case '-':
          return clampFiniteMathValue(a - b);
        case '*':
          return clampFiniteMathValue(a * b);
        case '/':
          if (Math.abs(b) < 1e-9) return 0;
          return clampFiniteMathValue(a / b);
        case '^': {
          // Guard fractional powers of negative numbers & overflow
          if (a < 0 && !Number.isInteger(b)) return 0;
          return clampFiniteMathValue(Math.pow(a, b));
        }
      }
    }
    case 'call1': {
      const x = evalNode(node.arg, ctx);
      switch (node.fn) {
        case 'sin':
          return clampFiniteMathValue(Math.sin(x));
        case 'cos':
          return clampFiniteMathValue(Math.cos(x));
        case 'tan':
          return clampFiniteMathValue(Math.tan(x));
        case 'abs':
          return clampFiniteMathValue(Math.abs(x));
        case 'sqrt':
          return x < 0 ? 0 : clampFiniteMathValue(Math.sqrt(x));
        case 'exp':
          return clampFiniteMathValue(Math.exp(Math.max(-40, Math.min(20, x))));
        case 'log':
          return x <= 1e-12 ? 0 : clampFiniteMathValue(Math.log(x));
        case 'floor':
          return clampFiniteMathValue(Math.floor(x));
        case 'ceil':
          return clampFiniteMathValue(Math.ceil(x));
        default:
          return 0;
      }
    }
    case 'call2': {
      const a = evalNode(node.arg0, ctx);
      const b = evalNode(node.arg1, ctx);
      switch (node.fn) {
        case 'pow':
          if (a < 0 && !Number.isInteger(b)) return 0;
          return clampFiniteMathValue(Math.pow(a, b));
        case 'min':
          return clampFiniteMathValue(Math.min(a, b));
        case 'max':
          return clampFiniteMathValue(Math.max(a, b));
        default:
          return 0;
      }
    }
  }
}

export function evaluateCompiledMath(
  compiled: CompiledMathExpr,
  ctx: Partial<MathEvalContext> = {}
): number {
  const safeCtx: MathEvalContext = {
    u: clampFiniteMathValue(ctx.u ?? 0),
    v: clampFiniteMathValue(ctx.v ?? 0),
    t: clampFiniteMathValue(ctx.t ?? 0)
  };
  return clampFiniteMathValue(evalNode(compiled.ast, safeCtx));
}

export function evaluateMathExpression(
  expression: string,
  ctx: Partial<MathEvalContext> = {}
): number {
  return evaluateCompiledMath(parseMathExpression(expression), ctx);
}

/**
 * Centers and uniformly scales any raw Float32Array point cloud (length = particleCount * 3)
 * into a finite, zero-centered bounding sphere of radius `targetRadius`.
 */
export function normalizePointCloudInPlace(
  positions: Float32Array,
  particleCount: number,
  targetRadius = HOLOGRAM_STAGE_MAX_RADIUS
): Float32Array {
  const safeCount = Math.min(particleCount, Math.floor(positions.length / 3));
  if (safeCount <= 0) return positions;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < safeCount; i++) {
    const idx = i * 3;
    const x = Number.isFinite(positions[idx]) ? positions[idx] : 0;
    const y = Number.isFinite(positions[idx + 1]) ? positions[idx + 1] : 0;
    const z = Number.isFinite(positions[idx + 2]) ? positions[idx + 2] : 0;
    positions[idx] = x;
    positions[idx + 1] = y;
    positions[idx + 2] = z;

    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  let maxRadial = 0;
  for (let i = 0; i < safeCount; i++) {
    const idx = i * 3;
    const dx = positions[idx] - cx;
    const dy = positions[idx + 1] - cy;
    const dz = positions[idx + 2] - cz;
    positions[idx] = dx;
    positions[idx + 1] = dy;
    positions[idx + 2] = dz;
    const r = Math.hypot(dx, dy, dz);
    if (r > maxRadial) maxRadial = r;
  }

  const clampedTarget = Math.max(0.25, Math.min(HOLOGRAM_STAGE_MAX_RADIUS, targetRadius));
  if (maxRadial > 1e-6) {
    const scale = clampedTarget / maxRadial;
    for (let i = 0; i < safeCount * 3; i++) {
      positions[i] *= scale;
    }
  } else {
    // Degenerate constant expression -> fallback compact unit Fibonacci sphere
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const fallbackR = clampedTarget * 0.65;
    for (let i = 0; i < safeCount; i++) {
      const y = 1 - (i / Math.max(1, safeCount - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      positions[i * 3] = Math.cos(theta) * r * fallbackR;
      positions[i * 3 + 1] = y * fallbackR;
      positions[i * 3 + 2] = Math.sin(theta) * r * fallbackR;
    }
  }

  return positions;
}

function sanitizeRange(
  range: [number, number] | undefined,
  fallback: [number, number]
): [number, number] {
  if (!Array.isArray(range) || range.length < 2) return fallback;
  const a = Number(range[0]);
  const b = Number(range[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-6) {
    return fallback;
  }
  return [clampFiniteMathValue(a), clampFiniteMathValue(b)];
}

export function evaluateParametricPointCloud(
  spec: HologramParametricSpec,
  particleCount: number,
  maxRadius = HOLOGRAM_STAGE_MAX_RADIUS
): { positions: Float32Array; layers: Float32Array } {
  const safeCount = Math.max(1, Math.min(40000, Math.floor(particleCount)));
  const exprX = parseMathExpression(spec.x);
  const exprY = parseMathExpression(spec.y);
  const exprZ = parseMathExpression(spec.z);

  const [uMin, uMax] = sanitizeRange(spec.uRange, [0, Math.PI * 2]);
  const [vMin, vMax] = sanitizeRange(spec.vRange, [0, Math.PI * 2]);
  const tVal = clampFiniteMathValue(typeof spec.t === 'number' ? spec.t : 0);
  const scaleMult =
    typeof spec.scale === 'number' && Number.isFinite(spec.scale)
      ? Math.max(0.25, Math.min(1.0, spec.scale))
      : 1.0;

  const positions = new Float32Array(safeCount * 3);
  const layers = new Float32Array(safeCount);

  // Stratified quasi-random (R2 golden sequence) across (u, v) avoids moiré grid aliasing
  // while remaining 100% deterministic for reproducible tests and crisp silhouettes.
  const g = 1.324717957244746;
  const a1 = 1 / g;
  const a2 = 1 / (g * g);
  const uSpan = uMax - uMin;
  const vSpan = vMax - vMin;

  const ctx: MathEvalContext = { u: 0, v: 0, t: tVal };
  for (let i = 0; i < safeCount; i++) {
    const su = (0.5 + a1 * (i + 1)) % 1;
    const sv = (0.5 + a2 * (i + 1)) % 1;
    ctx.u = uMin + su * uSpan;
    ctx.v = vMin + sv * vSpan;

    const px = evalNode(exprX.ast, ctx);
    const py = evalNode(exprY.ast, ctx);
    const pz = evalNode(exprZ.ast, ctx);

    const idx = i * 3;
    positions[idx] = clampFiniteMathValue(px);
    positions[idx + 1] = clampFiniteMathValue(py);
    positions[idx + 2] = clampFiniteMathValue(pz);
    layers[i] = sv;
  }

  normalizePointCloudInPlace(positions, safeCount, maxRadius * scaleMult);
  return { positions, layers };
}
