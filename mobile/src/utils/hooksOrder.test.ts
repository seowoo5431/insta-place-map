import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

/**
 * 훅 호출 규칙(react-hooks/rules-of-hooks) 회귀 검사.
 *
 * 2026-12-09 TestFlight `0.2.0 (1200)` 이 시작 1.3초 만에 죽었다. 원인은
 * `Rendered more hooks than during the previous render.` — `App.tsx` 의 `Root` 안에서
 * `if (auth.status !== 'signedIn') return ...` 아래에 `useCallback` 10개를 두어,
 * 첫 렌더(부팅·로그인 전)와 다음 렌더(세션 복원 후 홈)의 훅 개수가 달라진 것이었다.
 * 화면을 return 으로 고르는 컴포넌트는 어떤 상태로 렌더해도 같은 훅을 같은 순서로 불러야 한다.
 *
 * 이 테스트는 그 규칙을 소스에서 직접 확인한다. 렌더러(react-test-renderer 등)를 새로
 * 들이지 않고도, 조건부로만 실행되는 훅이 생기면 바로 실패한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = path.dirname(SRC);
const HOOK_NAME = /^use[A-Z0-9]/;

type Violation = { line: number; fn: string; hook: string; reason: string };

function isHookCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return HOOK_NAME.test(callee.text);
  if (ts.isPropertyAccessExpression(callee)) return HOOK_NAME.test(callee.name.text);
  return false;
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

function functionName(node: ts.Node): string {
  const named = node as ts.FunctionDeclaration & { name?: ts.Identifier };
  if (named.name && ts.isIdentifier(named.name)) return named.name.text;
  const parent = node.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return '(익명)';
}

/** 훅이 되어도 되는 함수인가 — 컴포넌트(대문자) 또는 커스텀 훅(use…). */
function hookHostAllowed(node: ts.Node): boolean {
  const name = functionName(node);
  return /^[A-Z]/.test(name) || /^use[A-Z0-9]/.test(name);
}

function nearestFunction(node: ts.Node): ts.Node | null {
  let current = node.parent;
  while (current) {
    if (isFunctionLike(current)) return current;
    current = current.parent;
  }
  return null;
}

/** 훅 호출과 함수 본문 사이에 조건 분기(if·삼항·&&·||·??·switch·반복·try)가 있는가. */
function conditionalAncestors(call: ts.Node, body: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  let node: ts.Node | undefined = call;
  while (node && node !== body) {
    const parent: ts.Node | undefined = node.parent;
    if (!parent) break;
    const conditional =
      ts.isIfStatement(parent) ||
      ts.isConditionalExpression(parent) ||
      ts.isCaseClause(parent) ||
      ts.isDefaultClause(parent) ||
      (ts.isBinaryExpression(parent) &&
        [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(
          parent.operatorToken.kind,
        )) ||
      ts.isForStatement(parent) ||
      ts.isForOfStatement(parent) ||
      ts.isForInStatement(parent) ||
      ts.isWhileStatement(parent) ||
      ts.isDoStatement(parent) ||
      ts.isTryStatement(parent) ||
      ts.isCatchClause(parent);
    if (conditional) out.push(parent);
    // 콜백 인자(`list.map(() => …)`) 안의 훅도 조건부 실행이다.
    if (ts.isCallExpression(parent) && node !== parent.expression && parent.arguments.includes(node as ts.Expression)) {
      out.push(parent);
    }
    node = parent;
  }
  return out;
}

/** 같은 함수 수준에서 훅보다 앞서 return/throw 로 빠져나가는 문장이 있는가. */
function earlyExitBefore(call: ts.Node, body: ts.Block): boolean {
  let top: ts.Node | undefined = call;
  while (top.parent && top.parent !== body) top = top.parent;
  const index = body.statements.indexOf(top as ts.Statement);
  if (index <= 0) return false;
  const exits = (node: ts.Node): boolean => {
    if (node !== body && isFunctionLike(node)) return false;
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
    return ts.forEachChild(node, exits) ?? false;
  };
  return body.statements.slice(0, index).some((statement) => exits(statement));
}

/** 파일 하나에서 규칙 위반을 찾는다. */
function findViolations(fileName: string, source: string): Violation[] {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind);
  const violations: Violation[] = [];

  const visit = (node: ts.Node) => {
    if (isFunctionLike(node)) {
      const fnBody = (node as ts.FunctionLikeDeclaration).body;
      const body = fnBody && ts.isBlock(fnBody) ? fnBody : null;
      if (body) {
        const hooks: ts.Node[] = [];
        const collect = (child: ts.Node) => {
          if (child !== body && isFunctionLike(child)) return; // 중첩 함수는 그 함수에서 따로 본다.
          if (isHookCall(child)) hooks.push(child);
          ts.forEachChild(child, collect);
        };
        ts.forEachChild(body, collect);

        for (const hook of hooks) {
          const { line } = sf.getLineAndCharacterOfPosition(hook.getStart(sf));
          const label = `${functionName(node)}()`;
          if (conditionalAncestors(hook, body).length > 0) {
            violations.push({ line: line + 1, fn: label, hook: hook.getText(sf).slice(0, 40), reason: '조건부 실행' });
          } else if (earlyExitBefore(hook, body)) {
            violations.push({ line: line + 1, fn: label, hook: hook.getText(sf).slice(0, 40), reason: '조기 return 뒤' });
          }
        }
      }
    } else if (isHookCall(node)) {
      const host = nearestFunction(node);
      if (host && !isFunctionLike(host)) {
        // 위에서 처리
      } else if (host && !hookHostAllowed(host)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        violations.push({ line: line + 1, fn: functionName(host), hook: node.getText(sf).slice(0, 40), reason: '일반 함수/콜백 안' });
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sf, visit);
  return violations;
}

function report(fileName: string, violations: Violation[]): string {
  return violations.map((v) => `  ${fileName}:${v.line} ${v.fn} ${v.hook} — ${v.reason}`).join('\n');
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

test('검사기 자체 — 조기 return 뒤·조건부 훅을 실제로 잡아낸다', () => {
  const bad = `
    function Screen({ signedIn }: { signedIn: boolean }) {
      const [a] = useState(0);
      if (!signedIn) return null;
      const onPress = useCallback(() => a, [a]);
      return onPress;
    }
  `;
  const violations = findViolations('bad.tsx', bad);
  assert.equal(violations.length, 1);
  assert.equal(violations[0]?.reason, '조기 return 뒤');

  const conditional = `
    function Screen({ on }: { on: boolean }) {
      const [a] = useState(0);
      if (on) { const [b] = useState(1); return b; }
      return a;
    }
  `;
  assert.equal(findViolations('conditional.tsx', conditional).length, 1);

  const inLoop = `
    function Screen({ list }: { list: number[] }) {
      for (const item of list) { useMemo(() => item, [item]); }
      return null;
    }
  `;
  assert.equal(findViolations('loop.tsx', inLoop).length, 1);

  const inCallback = `
    function Screen() {
      const items = [1, 2].map(() => useState(0));
      return items;
    }
  `;
  assert.ok(findViolations('callback.tsx', inCallback).length >= 1);
});

test('검사기 자체 — 규칙을 지킨 컴포넌트는 통과한다', () => {
  const good = `
    function Screen({ signedIn }: { signedIn: boolean }) {
      const [a] = useState(0);
      const onPress = useCallback(() => a, [a]);
      if (!signedIn) return null;
      return onPress;
    }
  `;
  assert.deepEqual(findViolations('good.tsx', good), []);
});

/**
 * Root 는 부팅(booting)·로그인 전(anonymous)·로그인 후(signedIn) 세 상태를 return 으로
 * 고른다. 어느 상태로 렌더해도 같은 훅을 같은 순서로 불러야 훅 개수 오류가 나지 않는다.
 */
test('App.tsx Root — 부팅·로그인 전·로그인 후 어느 경로로 렌더해도 훅이 같다', () => {
  const file = path.join(MOBILE, 'App.tsx');
  const violations = findViolations(file, readFileSync(file, 'utf8'));
  assert.deepEqual(violations, [], `훅 순서 위반:\n${report('App.tsx', violations)}`);
});

test('mobile 전체 — 조건부·조기 return 뒤 훅이 없다', () => {
  const files = [path.join(MOBILE, 'App.tsx'), ...sourceFiles(path.join(MOBILE, 'src'))];
  const failures: string[] = [];
  for (const file of files) {
    const violations = findViolations(file, readFileSync(file, 'utf8'));
    if (violations.length) failures.push(report(path.relative(MOBILE, file), violations));
  }
  assert.ok(files.length > 100, `검사한 파일이 너무 적습니다: ${files.length}`);
  assert.deepEqual(failures, [], `훅 순서 위반:\n${failures.join('\n')}`);
});
