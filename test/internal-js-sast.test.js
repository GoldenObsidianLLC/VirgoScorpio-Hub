'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  RULES,
  analyzeSource,
  scanRepository,
  toSarif,
  parseArguments,
  renderHelp
} = require('../scripts/security/sast-scan');

function git(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    shell: false
  });
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stderr);
  return String(result.stdout || '').trim();
}

function createRepository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-js-sast-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet']);
  git(root, ['config', 'user.name', 'Internal SAST Tests']);
  git(root, ['config', 'user.email', 'internal-sast-tests@example.invalid']);
  return root;
}

function commitFile(root, relativePath, content) {
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, 'utf8');
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'add synthetic SAST fixture']);
}

test('dynamic global eval and Function constructors are detected while member eval methods are not', () => {
  const source = [
    'function parse(input) { eval(input); }',
    'new Function(source);',
    'client.eval(script);',
    'redisClient.eval(luaSource);'
  ].join('\n');
  const result = analyzeSource(source, 'src/evaluation.js');

  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-001',
    'VSSEC-SAST-001'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [1, 2]);
});

test('bounded immutable aliases of global eval and Function evaluators are detected', () => {
  const source = [
    'const evaluate = globalThis.eval;',
    'const evaluateAgain = evaluate;',
    'const FunctionFactory = Function;',
    'evaluateAgain(untrustedSource);',
    'new FunctionFactory(untrustedBody);',
    "const { eval: redisEval } = redisClient;",
    'redisEval(script);'
  ].join('\n');

  const result = analyzeSource(source, 'src/evaluator-aliases.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-001',
    'VSSEC-SAST-001'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [4, 5]);
});

test('bounded const aliases of global-object roots resolve global evaluators', () => {
  const source = [
    'const root = globalThis;',
    'const nestedRoot = root;',
    'const evaluate = nestedRoot.eval;',
    'evaluate(untrustedSource);',
    'const functionRoot = global;',
    'const FunctionFactory = functionRoot.Function;',
    'new FunctionFactory(untrustedBody);'
  ].join('\\n');

  const result = analyzeSource(source, 'src/evaluator-global-root-aliases.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-001',
    'VSSEC-SAST-001'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [4, 7]);
});

test('global-object root aliases fail closed for shadowed, mutable and over-depth bindings', () => {
  const source = [
    'const root = globalThis;',
    'function shadowed(globalThis, input) { const localRoot = globalThis; localRoot.eval(input); }',
    'let mutableRoot = globalThis;',
    'mutableRoot.eval(input);',
    'const root0 = globalThis;',
    'const root1 = root0;',
    'const root2 = root1;',
    'const root3 = root2;',
    'const root4 = root3;',
    'const root5 = root4;',
    'root5.eval(input);'
  ].join('\\n');

  const result = analyzeSource(source, 'src/evaluator-global-root-negative.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings, []);
});

test('evaluator aliases fail closed for shadowed, mutable, duplicate and over-depth bindings', () => {
  const source = [
    'function shadowed(eval, Function, input) {',
    '  const localEval = eval;',
    '  const localFunction = Function;',
    '  localEval(input);',
    '  new localFunction(input);',
    '}',
    'let mutable = globalThis.eval;',
    'let reassigned = globalThis.eval;',
    'reassigned = value => value;',
    'mutable(input);',
    'reassigned(input);',
    'const first = globalThis.eval;',
    'var duplicate = first;',
    'var duplicate = value => value;',
    'duplicate(input);',
    'const depth0 = globalThis.eval;',
    'const depth1 = depth0;',
    'const depth2 = depth1;',
    'const depth3 = depth2;',
    'const depth4 = depth3;',
    'const depth5 = depth4;',
    'depth5(input);'
  ].join('\n');

  const result = analyzeSource(source, 'src/evaluator-alias-negative.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings, []);
});

test('shadowed eval and Function identifiers are not treated as global evaluators', () => {
  const source = [
    'function safe(eval, Function, input) {',
    '  eval(input);',
    '  new Function(input);',
    '}',
    'const eval = value => value;',
    'const Function = value => value;',
    'eval(input);',
    'Function(input);'
  ].join('\n');

  const result = analyzeSource(source, 'src/shadowed.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings, []);
});

test('CommonJS namespace and destructured node:vm aliases are resolved', () => {
  const source = [
    "const vm = require('node:vm');",
    "const { runInNewContext: execute } = require('node:vm');",
    'vm.runInThisContext(source);',
    'execute(untrustedSource);',
    'new vm.Script(dynamicSource);'
  ].join('\n');

  const result = analyzeSource(source, 'src/vm-runner.js');
  assert.equal(result.complete, true);
  assert.equal(result.findings.length, 3);
  assert.ok(result.findings.every(item => item.ruleId === 'VSSEC-SAST-001'));
});

test('ES module imports and aliases of node:vm APIs are resolved', () => {
  const source = [
    "import * as vm from 'node:vm';",
    "import { runInNewContext as evaluate } from 'node:vm';",
    'vm.runInContext(source, context);',
    'evaluate(dynamicCode);'
  ].join('\n');

  const result = analyzeSource(source, 'src/vm-runner.mjs');
  assert.equal(result.complete, true);
  assert.equal(result.sourceType, 'module');
  assert.equal(result.findings.length, 2);
});

test('CommonJS child_process aliases detect dynamic exec and shell-enabled spawn', () => {
  const source = [
    "const childProcess = require('node:child_process');",
    "const { exec: run } = require('child_process');",
    'run(command);',
    "childProcess.spawn('tool', [userArgument], { shell: true });",
    "childProcess.spawn('git', ['status'], { shell: false });",
    "childProcess.exec('git status');"
  ].join('\n');

  const result = analyzeSource(source, 'scripts/runner.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-002',
    'VSSEC-SAST-002'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [3, 4]);
});

test('shell execution requires an explicit shell option and dynamic input for spawn or execFile', () => {
  const source = [
    "const cp = require('child_process');",
    "cp.spawn('tool', [input]);",
    "cp.execFile('tool', ['--safe'], { shell: true });",
    "cp.execFile('tool', [input], { shell: true });",
    "cp.spawn('tool', [input], { shell: false });",
    "cp.exec('tool --safe');",
    'cp.exec(buildCommand());'
  ].join('\n');

  const result = analyzeSource(source, 'scripts/process.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.line), [4, 7]);
});

test('shell-enabled child_process calls resolve immutable frozen options aliases', () => {
  const source = [
    "const cp = require('child_process');",
    'const frozenOptions = Object.freeze({ shell: true });',
    "cp.spawn('tool', [userInput], frozenOptions);",
    "cp.spawn('tool', Object.freeze({ shell: true }));",
    "cp.execFile('tool', [userInput], Object.freeze({ shell: true }));"
  ].join('\n');

  const result = analyzeSource(source, 'scripts/frozen-process-options.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-002',
    'VSSEC-SAST-002',
    'VSSEC-SAST-002',
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [3, 4, 5]);
});

test('shell-enabled child_process rule does not trust mutable or shadowed frozen option aliases', () => {
  const source = [
    "const cp = require('child_process');",
    'const mutableOptions = { shell: true };',
    "cp.spawn('tool', [userInput], mutableOptions);",
    'let reassignableOptions = Object.freeze({ shell: true });',
    "cp.execFile('tool', [userInput], reassignableOptions);",
    'const Object = { freeze: value => value };',
    'const fakeFrozenOptions = Object.freeze({ shell: true });',
    "cp.spawn('tool', [userInput], fakeFrozenOptions);"
  ].join('\n');

  const result = analyzeSource(source, 'scripts/mutable-process-options.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings, []);
});

test('same-named functions on unrelated modules are not mistaken for child_process APIs', () => {
  const source = [
    "const metrics = require('./metrics');",
    'metrics.exec(command);',
    'logger.spawn(command);',
    'redis.eval(script);'
  ].join('\n');

  const result = analyzeSource(source, 'src/unrelated.js');
  assert.deepEqual(result.findings, []);
});

test('var-bound require aliases resolve in the function scope', () => {
  const source = [
    'function run(input) {',
    "  if (input) { var cp = require('child_process'); }",
    '  cp.exec(command);',
    '}'
  ].join('\n');

  const result = analyzeSource(source, 'src/var-scope.js');
  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), ['VSSEC-SAST-002']);
});

test('TypeScript, TSX and JSX are parsed through ESTree and retain existing rule detection', () => {
  const typeScript = analyzeSource([
    "import { exec as run } from 'node:child_process';",
    'type RequestLike = { query: { command: string } };',
    'function handler(req: RequestLike): void {',
    '  const command = req.query.command as string;',
    '  run(command);',
    '  fetch(req.query.url as string);',
    '}'
  ].join('\n'), 'apps/api/src/handler.ts');
  const typedFs = analyzeSource([
    "import { readFile } from 'node:fs/promises';",
    'type RequestLike = { params: { file: string } };',
    'async function download(req: RequestLike) {',
    '  await readFile(req.params.file as string);',
    '}'
  ].join('\n'), 'apps/api/src/download.ts');
  const tsx = analyzeSource([
    'type Props = { html: string };',
    'function Component({ html }: Props) {',
    '  const output = document.getElementById("output")!;',
    '  output.innerHTML = html as string;',
    '  return <div>{html}</div>;',
    '}'
  ].join('\n'), 'apps/admin/src/component.tsx');
  const jsx = analyzeSource([
    'function render(html) {',
    '  const output = document.getElementById("output");',
    '  output.innerHTML = html;',
    '  return <div>{html}</div>;',
    '}'
  ].join('\n'), 'apps/admin/src/component.jsx');

  assert.equal(typeScript.complete, true);
  assert.equal(typeScript.parserName, 'babel');
  assert.deepEqual(typeScript.findings.map(item => item.ruleId), ['VSSEC-SAST-002', 'VSSEC-SAST-004']);
  assert.equal(typedFs.complete, true);
  assert.deepEqual(typedFs.findings.map(item => item.ruleId), ['VSSEC-SAST-005']);
  assert.equal(tsx.complete, true);
  assert.equal(tsx.parserName, 'babel');
  assert.deepEqual(tsx.findings.map(item => item.ruleId), ['VSSEC-SAST-003']);
  assert.equal(jsx.complete, true);
  assert.equal(jsx.parserName, 'babel');
  assert.deepEqual(jsx.findings.map(item => item.ruleId), ['VSSEC-SAST-003']);
});

test('TypeScript parameter properties shadow globals and type wrappers preserve syntactic analysis', () => {
  const source = [
    "import type { Request } from './types';",
    'type Fetch = typeof globalThis.fetch;',
    'class Controller {',
    '  constructor(private readonly fetch: Fetch, req: Request) {',
    '    fetch(req.url as string);',
    '  }',
    '}'
  ].join('\n');
  const result = analyzeSource(source, 'apps/api/src/controller.ts');

  assert.equal(result.complete, true);
  assert.deepEqual(result.findings, []);
});
test('invalid JavaScript and AST node limits are reported as incomplete coverage', () => {
  const invalid = analyzeSource('function {', 'src/invalid.js');
  const bounded = analyzeSource('eval(input);', 'src/bounded.js', { maxNodesPerFile: 1 });

  assert.equal(invalid.complete, false);
  assert.equal(invalid.errorCode, 'JAVASCRIPT_PARSE_ERROR');
  assert.equal(bounded.complete, false);
  assert.equal(bounded.errorCode, 'AST_NODE_LIMIT_REACHED');
});

test('expression-level SAST traversal limits make coverage PARTIAL instead of hiding unanalysed sinks', t => {
  const nestedAtLimit = '['.repeat(12) + 'req.query.url' + ']'.repeat(12);
  const nestedBeyondLimit = '['.repeat(13) + 'req.query.url' + ']'.repeat(13);
  const withinDepth = analyzeSource(
    `function handler(req) { fetch(${nestedAtLimit}); }`,
    'apps/api/src/depth-within-limit.js'
  );
  const overDepth = analyzeSource(
    `function handler(req) { fetch(${nestedBeyondLimit}); }`,
    'apps/api/src/depth-over-limit.js'
  );

  assert.equal(withinDepth.complete, true);
  assert.deepEqual(withinDepth.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);

  const unrelatedDeepExpression = analyzeSource(
    `function handler(input) { fetch(${nestedBeyondLimit}); }`,
    'scripts/unrelated-deep-expression.js'
  );
  assert.equal(unrelatedDeepExpression.complete, true);
  assert.equal(unrelatedDeepExpression.analysisLimitHits, 0);
  assert.deepEqual(unrelatedDeepExpression.findings, []);

  const capturedRequest = analyzeSource(
    [
      'function outer(req) {',
      '  function inner() {',
      '    fetch(req.query.url);',
      '  }',
      '}'
    ].join('\n'),
    'apps/api/src/captured-request.js'
  );
  assert.equal(capturedRequest.complete, true);
  assert.deepEqual(capturedRequest.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);

  assert.equal(overDepth.complete, false);
  assert.equal(overDepth.errorCode, 'SAST_EXPRESSION_ANALYSIS_LIMIT_REACHED');
  assert.equal(overDepth.analysisLimitHits, 1);
  assert.deepEqual(overDepth.analysisLimitKinds, {
    'request-source-expression-depth-limit': 1
  });

  const wideArray = `[req.query.url, ${Array.from({ length: 140 }, () => '0').join(', ')}]`;
  const overNodeLimit = analyzeSource(
    `function handler(req) { fetch(${wideArray}); }`,
    'apps/api/src/node-limit.js'
  );
  assert.equal(overNodeLimit.complete, false);
  assert.equal(overNodeLimit.errorCode, 'SAST_EXPRESSION_ANALYSIS_LIMIT_REACHED');
  assert.deepEqual(overNodeLimit.analysisLimitKinds, {
    'request-source-expression-node-limit': 1
  });

  const aliasLines = [
    "const https = require('node:https');",
    'function handler(req) {',
    '  const options0 = { hostname: req.query.hostname };'
  ];
  for (let index = 1; index <= 9; index += 1) {
    aliasLines.push(`  const options${index} = options${index - 1};`);
  }
  aliasLines.push('  https.request(options9);', '}');
  const optionsSource = aliasLines.join('\n');
  const overAliasDepth = analyzeSource(optionsSource, 'apps/api/src/options-depth.js');
  assert.equal(overAliasDepth.complete, false);
  assert.equal(overAliasDepth.errorCode, 'SAST_EXPRESSION_ANALYSIS_LIMIT_REACHED');
  assert.deepEqual(overAliasDepth.analysisLimitKinds, {
    'http-options-analysis-depth-limit': 1
  });

  const root = createRepository(t);
  commitFile(root, 'apps/api/src/options-depth.js', optionsSource);
  const report = scanRepository(root);
  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.analysis.complete, false);
  assert.equal(report.coverage.analysis.expressionLimitFiles, 1);
  assert.equal(report.coverage.analysis.expressionLimitHits, 1);
  assert.deepEqual(report.coverage.analysis.expressionLimitKinds, {
    'http-options-analysis-depth-limit': 1
  });
  assert.deepEqual(report.coverage.analysis.expressionLimitPaths, ['apps/api/src/options-depth.js']);
  assert.equal(report.coverage.analysis.expressionLimitPathsTruncated, false);
  assert.equal(report.coverage.workingTree.errorCode, 'SAST_EXPRESSION_ANALYSIS_INCOMPLETE');

  const manyRoot = createRepository(t);
  for (let index = 0; index < 51; index += 1) {
    const relativePath = `apps/api/src/depth-${String(index).padStart(2, '0')}.js`;
    const absolutePath = path.join(manyRoot, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, `function handler(req) { fetch(${nestedBeyondLimit}); }`, 'utf8');
  }
  git(manyRoot, ['add', '--', 'apps/api/src']);
  git(manyRoot, ['commit', '--quiet', '-m', 'add synthetic SAST fixtures']);
  const manyReport = scanRepository(manyRoot);
  assert.equal(manyReport.coverage.analysis.expressionLimitFiles, 51);
  assert.equal(manyReport.coverage.analysis.expressionLimitPaths.length, 50);
  assert.equal(manyReport.coverage.analysis.expressionLimitPathsTruncated, true);
  assert.deepEqual(
    manyReport.coverage.analysis.expressionLimitPaths,
    [...manyReport.coverage.analysis.expressionLimitPaths].sort((left, right) => left.localeCompare(right))
  );
});

test('source scanner emits deterministic normalized findings and redacted SARIF', t => {
  const root = createRepository(t);
  const source = [
    "const { exec } = require('node:child_process');",
    'exec(commandFromRequest);',
    'client.eval(scriptFromRequest);',
    'module.exports = true;'
  ].join('\n');
  commitFile(root, 'src/runner.js', source);

  const first = scanRepository(root);
  const second = scanRepository(root);
  const serialized = JSON.stringify(first);
  const sarif = toSarif(first, {
    rules: RULES,
    scannerName: 'virgoscorpio-internal-js-sast',
    scannerVersion: '0.1.0',
    automationId: 'virgoscorpio.internal-js-sast/v1'
  });

  assert.equal(first.status, 'FINDINGS');
  assert.equal(first.coverage.complete, true);
  assert.deepEqual(first.findings.map(item => item.ruleId), ['VSSEC-SAST-002']);
  assert.equal(JSON.stringify(second), serialized);
  assert.equal(serialized.includes('commandFromRequest'), false);
  assert.equal(serialized.includes('scriptFromRequest'), false);
  assert.equal(sarif.runs[0].tool.driver.rules.length, RULES.length);
  assert.equal(sarif.runs[0].tool.driver.name, 'virgoscorpio-internal-js-sast');
  assert.equal(sarif.runs[0].results[0].ruleId, 'VSSEC-SAST-002');
  assert.equal(sarif.runs[0].results[0].ruleIndex, 1);
});

test('parse errors in repository source make the scan PARTIAL, not CLEAN', t => {
  const root = createRepository(t);
  commitFile(root, 'src/invalid.js', 'function {\n');
  const report = scanRepository(root);

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.parser.parseErrors, 1);
  assert.equal(report.coverage.workingTree.errorCode, 'SAST_PARSER_COVERAGE_INCOMPLETE');
});

test('repository scans TypeScript and TSX files without marking language coverage partial', t => {
  const root = createRepository(t);
  commitFile(root, 'src/model.ts', 'export interface Model { id: string }\n');
  commitFile(root, 'src/view.tsx', 'export const View = () => <main />;\n');
  const report = scanRepository(root);

  assert.equal(report.status, 'CLEAN');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.coverage.parser.unsupportedFiles, 0);
  assert.equal(report.coverage.parser.babelFilesParsed, 2);
  assert.equal(report.coverage.parser.filesByExtension.ts, 1);
  assert.equal(report.coverage.parser.filesByExtension.tsx, 1);
});
test('library mutation rule requires the exact transaction-bound capability callback', () => {
  const helpers = capability => [
    'async function assertLibraryCapability(ctx, queryable, siteId) {',
    "  await ctx.assertSiteCapabilityInTransaction(queryable, ctx, siteId, ctx.actor.user.id, '" + capability + "');",
    '}',
    'function libraryMutationAuthorization(ctx, siteId) {',
    '  return queryable => assertLibraryCapability(ctx, queryable, siteId);',
    '}'
  ].join('\n');
  const route = calls => [
    'async function handleLibraryRoute(ctx) {',
    '  const { libraryStore } = ctx;',
    "  const siteId = '11111111-1111-4111-8111-111111111111';",
    ...calls,
    '}'
  ].join('\n');
  const safeCalls = [
    '  await libraryStore.upload({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.updateMetadata({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.replaceVersion({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.createVariant({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.markOptimization({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.delete({ authorize: libraryMutationAuthorization(ctx, siteId) });',
    '  await libraryStore.list({ siteId });'
  ];
  const safe = analyzeSource(helpers('library:manage') + '\n' + route(safeCalls), 'apps/api/src/library-routes.js');
  assert.equal(safe.complete, true);
  assert.deepEqual(safe.findings, []);

  const realRouteSource = fs.readFileSync(path.join(__dirname, '../apps/api/src/library-routes.js'), 'utf8');
  const realRoute = analyzeSource(realRouteSource, 'apps/api/src/library-routes.js');
  assert.equal(realRoute.complete, true);
  assert.deepEqual(realRoute.findings.filter(item => item.ruleId === 'VSSEC-SAST-006'), []);

  const missing = analyzeSource(
    helpers('library:manage') + '\n' + route(['  await libraryStore.upload({ siteId });']),
    'apps/api/src/library-routes.js'
  );
  assert.deepEqual(missing.findings.map(item => item.ruleId), ['VSSEC-SAST-006']);

  const wrongCallback = analyzeSource(
    helpers('library:manage') + '\n' + route(['  await libraryStore.delete({ siteId, authorize: async () => true });']),
    'apps/api/src/library-routes.js'
  );
  assert.deepEqual(wrongCallback.findings.map(item => item.ruleId), ['VSSEC-SAST-006']);

  const wrongCapability = analyzeSource(
    helpers('content:read') + '\n' + route(['  await libraryStore.replaceVersion({ authorize: libraryMutationAuthorization(ctx, siteId) });']),
    'apps/api/src/library-routes.js'
  );
  assert.deepEqual(wrongCapability.findings.map(item => item.ruleId), ['VSSEC-SAST-006']);

  const duplicateAuthorization = analyzeSource(
    helpers('library:manage') + '\n' + route(['  await libraryStore.upload({ siteId, authorize: libraryMutationAuthorization(ctx, siteId), authorize: async () => true });']),
    'apps/api/src/library-routes.js'
  );
  const spreadOverride = analyzeSource(
    helpers('library:manage') + '\n' + route([
      '  const options = { authorize: async () => true };',
      '  await libraryStore.upload({ authorize: libraryMutationAuthorization(ctx, siteId), ...options });'
    ]),
    'apps/api/src/library-routes.js'
  );
  assert.deepEqual(duplicateAuthorization.findings.map(item => item.ruleId), ['VSSEC-SAST-006']);
  assert.deepEqual(spreadOverride.findings.map(item => item.ruleId), ['VSSEC-SAST-006']);

  const unrelated = analyzeSource(
    helpers('library:manage') + '\n' + route(['  await otherStore.upload({ siteId });']),
    'apps/api/src/library-routes.js'
  );
  const nonRouteModule = analyzeSource(
    helpers('library:manage') + '\n' + route(['  await libraryStore.upload({ siteId });']),
    'packages/library/src/file-store.js'
  );
  assert.deepEqual(unrelated.findings, []);
  assert.deepEqual(nonRouteModule.findings, []);
});

test('every rule has complete declarative threat metadata and exports it to JSON and SARIF', t => {
  const root = createRepository(t);
  commitFile(root, 'src/safe.js', 'const value = 1;');
  const report = scanRepository(root);
  const requiredFields = [
    'id',
    'name',
    'description',
    'owner',
    'threat',
    'sources',
    'sinks',
    'safeWrappers',
    'severity',
    'severityRationale',
    'confidence',
    'references',
    'limitations',
    'firstSupportedVersion'
  ];

  assert.equal(report.rules.length, 6);
  assert.deepEqual(report.rules, RULES);
  for (const rule of RULES) {
    for (const field of requiredFields) assert.ok(Object.hasOwn(rule, field), `missing ${field} on ${rule.id}`);
    for (const field of ['sources', 'sinks', 'safeWrappers', 'references', 'limitations']) {
      assert.ok(Array.isArray(rule[field]), `${field} must be an array on ${rule.id}`);
      assert.ok(Object.isFrozen(rule[field]), `${field} must be immutable on ${rule.id}`);
    }
    assert.ok(Object.isFrozen(rule), `${rule.id} metadata must be immutable`);
    assert.match(rule.firstSupportedVersion, /^0\.\d+\.\d+$/);
  }

  const sarif = toSarif(report, {
    rules: RULES,
    scannerName: 'virgoscorpio-internal-js-sast',
    scannerVersion: '0.6.0',
    automationId: 'virgoscorpio.internal-js-sast/v1'
  });
  const exported = new Map(sarif.runs[0].tool.driver.rules.map(rule => [rule.id, rule]));

  for (const rule of RULES) {
    const entry = exported.get(rule.id);
    assert.ok(entry, `missing SARIF catalog entry for ${rule.id}`);
    assert.equal(entry.helpUri, rule.references[0]);
    assert.equal(entry.properties.owner, rule.owner);
    assert.equal(entry.properties.confidence, rule.confidence);
    assert.equal(entry.properties.threat, rule.threat);
    assert.deepEqual(entry.properties.sources, rule.sources);
    assert.deepEqual(entry.properties.sinks, rule.sinks);
    assert.deepEqual(entry.properties.safeWrappers, rule.safeWrappers);
    assert.equal(entry.properties.severityRationale, rule.severityRationale);
    assert.deepEqual(entry.properties.references, rule.references);
    assert.deepEqual(entry.properties.limitations, rule.limitations);
    assert.equal(entry.properties.firstSupportedVersion, rule.firstSupportedVersion);
  }
});

test('scanner CLI validation rejects invalid formats and resource bounds', () => {
  assert.throws(() => parseArguments(['--format=xml']), /Format must be json or sarif/);
  assert.throws(() => parseArguments(['--max-file-bytes=0']), /positive integer/);
  assert.throws(() => parseArguments(['--max-nodes-per-file=NaN']), /positive integer/);
  assert.match(renderHelp(), /request-derived HTTP destinations/);
  assert.match(renderHelp(), /request-derived filesystem paths/);
});

test('later lexical and function declarations shadow global eval throughout their scope', () => {
  const lexical = analyzeSource(
    'function execute(input) { eval(input); var eval = value => value; }',
    'src/later-var-shadow.js'
  );
  const functionDeclaration = analyzeSource(
    'execute(input); function execute(value) { return value; }',
    'src/later-function.js'
  );
  const moduleImport = analyzeSource(
    "evaluate(source); import { runInNewContext as evaluate } from 'node:vm';",
    'src/later-import.mjs'
  );

  assert.deepEqual(lexical.findings, []);
  assert.deepEqual(functionDeclaration.findings, []);
  assert.equal(moduleImport.findings.length, 1);
  assert.equal(moduleImport.findings[0].ruleId, 'VSSEC-SAST-001');
});

test('global object evaluators are detected while shadowed globalThis is not', () => {
  const detected = analyzeSource(
    'globalThis.eval(input); new globalThis.Function(source);',
    'src/global-object.js'
  );
  const shadowed = analyzeSource(
    'function run(globalThis, input) { globalThis.eval(input); }',
    'src/shadowed-global.js'
  );

  assert.deepEqual(detected.findings.map(item => item.ruleId), [
    'VSSEC-SAST-001',
    'VSSEC-SAST-001'
  ]);
  assert.deepEqual(shadowed.findings, []);
});

test('ES module child_process imports are resolved, but a locally shadowed require is not', () => {
  const imported = analyzeSource([
    'run(command);',
    "import { exec as run } from 'node:child_process';"
  ].join('\n'), 'src/late-child-import.mjs');
  const shadowed = analyzeSource([
    'function run(command) {',
    '  cp.exec(command);',
    "  const require = name => ({});",
    "  const cp = require('node:child_process');",
    '}'
  ].join('\n'), 'src/shadowed-require.js');

  assert.deepEqual(imported.findings.map(item => item.ruleId), ['VSSEC-SAST-002']);
  assert.deepEqual(shadowed.findings, []);
});

test('dynamic DOM HTML sinks are detected while static markup and text sinks remain clean', () => {
  const source = [
    'element.innerHTML = userInput;',
    "element['outerHTML'] = render(userInput);",
    "element.insertAdjacentHTML('beforeend', userInput);",
    'document.write(userInput);',
    "document.writeln('prefix', userInput);",
    "element.innerHTML = '';",
    "element.outerHTML = '<p>constant</p>';",
    'element.innerHTML = `<p>constant</p>`;',
    'element.textContent = userInput;',
    'logger.write(userInput);',
    'element.innerHTML += userInput;',
    "element.insertAdjacentHTML('beforeend', '<p>constant</p>');",
    'function local(document) { document.write(userInput); }'
  ].join('\n');
  const result = analyzeSource(source, 'src/dom-output.js');

  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-003',
    'VSSEC-SAST-003',
    'VSSEC-SAST-003',
    'VSSEC-SAST-003',
    'VSSEC-SAST-003',
    'VSSEC-SAST-003'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [1, 2, 3, 4, 5, 11]);
});

test('reviewed math-render HTML is trusted only for the exact const request and rendered branch', () => {
  const reviewedSource = [
    'async function render(formula) {',
    "  const data = await json('/api/v1/math/render', 'POST', { formula });",
    '  if (data.rendered) {',
    "    const output = el('div', 'math-rendered');",
    '    output.innerHTML = data.html;',
    '  }',
    '}'
  ].join('\n');
  const wrongEndpoint = reviewedSource.replace('/api/v1/math/render', '/api/v1/other/render');
  const missingGuard = reviewedSource.replace('if (data.rendered) {', 'if (true) {');

  assert.deepEqual(analyzeSource(reviewedSource, 'apps/admin/assets/platform.js').findings, []);
  assert.deepEqual(
    analyzeSource(reviewedSource, 'src/unreviewed-render.js').findings.map(item => item.ruleId),
    ['VSSEC-SAST-003']
  );
  assert.deepEqual(
    analyzeSource(wrongEndpoint, 'apps/admin/assets/platform.js').findings.map(item => item.ruleId),
    ['VSSEC-SAST-003']
  );
  assert.deepEqual(
    analyzeSource(missingGuard, 'apps/admin/assets/platform.js').findings.map(item => item.ruleId),
    ['VSSEC-SAST-003']
  );
});

test('math-render browser route remains bound to the reviewed API renderer and escaped fallback', () => {
  const adminSource = fs.readFileSync(
    path.resolve(__dirname, '../apps/admin/assets/platform.js'),
    'utf8'
  );
  const routeSource = fs.readFileSync(
    path.resolve(__dirname, '../apps/api/src/platform-routes.js'),
    'utf8'
  );
  const rendererSource = fs.readFileSync(
    path.resolve(__dirname, '../packages/math/src/renderer.js'),
    'utf8'
  );
  const adminAnalysis = analyzeSource(adminSource, 'apps/admin/assets/platform.js');

  assert.deepEqual(adminAnalysis.findings.filter(item => item.ruleId === 'VSSEC-SAST-003'), []);
  assert.match(routeSource, /renderMath\(body\.formula/);
  assert.match(routeSource, /sendJson\(res,200,\{\.\.\.rendered,requestId\}\)/);
  assert.match(rendererSource, /validateFormula\(tex\)/);
  assert.match(rendererSource, /trust:\s*false/);
  assert.match(rendererSource, /strict:\s*'error'/);
  assert.match(rendererSource, /maxSize:\s*10/);
  assert.match(rendererSource, /maxExpand:\s*1000/);
  assert.match(rendererSource, /escapeHtmlText\(tex\)/);
});

test('request-derived destinations are detected at outbound fetch and Node HTTP sinks', () => {
  const direct = analyzeSource([
    'async function handler(req) {',
    '  await fetch(req.body.callbackUrl);',
    '}'
  ].join('\n'), 'packages/example/src/outbound.js');

  const alias = analyzeSource([
    'async function handler(request) {',
    '  const endpoint = request.query.endpoint;',
    '  const destination = endpoint;',
    "  await fetch(new URL('/health', destination));",
    '}'
  ].join('\n'), 'packages/example/src/alias.js');

  const importedHttp = analyzeSource([
    "import { request as httpsRequest } from 'node:https';",
    'function handler(req) {',
    "  httpsRequest({ hostname: req.headers.host, path: '/health' });",
    '}'
  ].join('\n'), 'packages/example/src/http-request.mjs');

  assert.deepEqual(direct.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);
  assert.deepEqual(alias.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);
  assert.deepEqual(importedHttp.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);
  assert.deepEqual(
    [direct, alias, importedHttp].map(result => result.complete),
    [true, true, true]
  );
});

test('request-derived destructured properties are followed at outbound and filesystem sinks', () => {
  const outbound = analyzeSource([
    'async function handler(req) {',
    '  const { url: destination } = req.query;',
    '  await fetch(destination);',
    '  const { body: { callbackUrl } } = req;',
    '  await fetch(callbackUrl);',
    '  const { unrelated } = req;',
    '  await fetch(unrelated);',
    '}'
  ].join('\n'), 'packages/example/src/destructured-outbound.js');

  const filesystem = analyzeSource([
    "const fs = require('node:fs');",
    'function handler(request) {',
    '  const { params: { file } } = request;',
    '  fs.readFile(file);',
    '  const { unrelated } = request;',
    '  fs.readFile(unrelated);',
    '}'
  ].join('\n'), 'apps/api/src/destructured-filesystem.js');

  assert.equal(outbound.complete, true);
  assert.deepEqual(outbound.findings.map(item => item.ruleId), [
    'VSSEC-SAST-004',
    'VSSEC-SAST-004'
  ]);
  assert.equal(filesystem.complete, true);
  assert.deepEqual(filesystem.findings.map(item => item.ruleId), [
    'VSSEC-SAST-005'
  ]);
});

test('outbound URL rule excludes trusted configuration, absolute URLs, shadowed fetch and browser clients', () => {
  const source = [
    "const req = { body: { url: 'https://fixed.example.test' } };",
    'fetch(req.body.url);',
    'async function configured(req) {',
    '  const endpoint = process.env.UPSTREAM_URL;',
    '  await fetch(endpoint);',
    "  await fetch(new URL('https://fixed.example.test/health', req.headers.host));",
    '  await fetch({ hostname: req.headers.host });',
    '}',
    'async function shadowed(fetch, req) {',
    '  await fetch(req.body.url);',
    '}'
  ].join('\n');
  const serverResult = analyzeSource(source, 'packages/example/src/configured.js');
  const browserResult = analyzeSource(
    'async function load(req) { await fetch(req.body.url); }',
    'apps/admin/assets/platform.js'
  );

  assert.deepEqual(serverResult.findings, []);
  assert.deepEqual(browserResult.findings, []);

  const optionHeaders = analyzeSource([
    "import { request as httpsRequest } from 'node:https';",
    'function handler(req) {',
    "  const options = { hostname: 'api.example.test', path: '/v1', headers: { authorization: req.headers.authorization } };",
    '  httpsRequest(options);',
    '}'
  ].join('\n'), 'packages/example/src/headers-only.mjs');

  const optionHostAlias = analyzeSource([
    "const https = require('node:https');",
    'function handler(request) {',
    '  const targetHost = request.headers.host;',
    "  const options = { hostname: targetHost, path: '/v1' };",
    '  https.get(options);',
    '}'
  ].join('\n'), 'packages/example/src/options-alias.js');

  const spreadHost = analyzeSource([
    "const https = require('node:https');",
    'function handler(req) {',
    '  const target = { host: req.query.host };',
    "  https.request({ ...target, path: '/v1' });",
    '}'
  ].join('\n'), 'packages/example/src/options-spread.js');

  assert.deepEqual(optionHeaders.findings, []);
  assert.deepEqual(optionHostAlias.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);
  assert.deepEqual(spreadHost.findings.map(item => item.ruleId), ['VSSEC-SAST-004']);
});

test('Node HTTP URL overloads inspect destination overrides in their second options argument', () => {
  const source = [
    "const https = require('node:https');",
    'function handler(req) {',
    "  https.request('https://fixed.example.test/path', { hostname: req.query.host });",
    '  const overrides = { host: req.headers.host, port: req.query.port };',
    "  https.get(new URL('https://fixed.example.test/path'), overrides);",
    '  https.request({ socketPath: req.query.socketPath });',
    '  const callback = () => req.query.endpoint;',
    "  https.request('https://fixed.example.test/path', callback);",
    "  https.request('https://fixed.example.test/path', { headers: req.headers, path: req.query.path });",
    '}'
  ].join('\n');
  const result = analyzeSource(source, 'apps/api/src/http-overrides.js');

  assert.equal(result.complete, true);
  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-004',
    'VSSEC-SAST-004',
    'VSSEC-SAST-004'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [3, 5, 6]);
});

test('request-derived filesystem paths are detected through fs aliases and path builders', () => {
  const namespaceImport = analyzeSource([
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'async function handler(req) {',
    '  const file = path.resolve(storageRoot, req.params.file);',
    '  await fs.promises.readFile(file);',
    '}'
  ].join('\n'), 'packages/example/src/download.js');

  const namedImport = analyzeSource([
    "import { writeFile as save } from 'node:fs/promises';",
    'async function handler(request) {',
    '  await save(request.body.destination, Buffer.from("data"));',
    '}'
  ].join('\n'), 'apps/api/src/upload-helper.mjs');

  const twoPathArguments = analyzeSource([
    "const fs = require('node:fs');",
    'function handler(req) {',
    '  fs.renameSync(req.query.source, req.query.destination);',
    '}'
  ].join('\n'), 'packages/example/src/rename.js');

  assert.deepEqual(namespaceImport.findings.map(item => item.ruleId), ['VSSEC-SAST-005']);
  assert.deepEqual(namedImport.findings.map(item => item.ruleId), ['VSSEC-SAST-005']);
  assert.deepEqual(twoPathArguments.findings.map(item => item.ruleId), ['VSSEC-SAST-005']);
});

test('filesystem path rule excludes configuration paths, generated storage keys, shadowed fs and browser code', () => {
  const source = [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const configured = path.resolve(process.cwd(), 'var', 'files');",
    'async function stored(asset) {',
    '  const file = path.resolve(configured, asset.storage_key);',
    '  await fs.promises.readFile(file);',
    '}',
    'async function shadowed(fs, req) {',
    '  fs.readFile(req.params.path);',
    '}'
  ].join('\n');
  const serverResult = analyzeSource(source, 'packages/example/src/storage.js');
  const browserResult = analyzeSource(
    'async function load(req) { await fetch(req.params.path); }',
    'apps/admin/assets/platform.js'
  );
  const guardedPath = analyzeSource([
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'async function handler(req) {',
    '  const file = path.resolve(assetRoot, req.params.file);',
    '  if (!file.startsWith(assetRoot + path.sep)) throw new Error("outside root");',
    '  await fs.promises.readFile(file);',
    '}'
  ].join('\n'), 'apps/api/src/guarded-download.js');
  const guardedBase = analyzeSource([
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'async function handler(request) {',
    "  const base = path.resolve(__dirname, '../assets') + path.sep;",
    "  const file = path.resolve(__dirname, '../assets', request.query.asset);",
    '  if (!file.startsWith(base)) return;',
    '  return fs.readFileSync(file);',
    '}'
  ].join('\n'), 'apps/api/src/guarded-assets.js');

  assert.deepEqual(serverResult.findings, []);
  assert.deepEqual(browserResult.findings, []);
  assert.deepEqual(guardedPath.findings, []);
  assert.deepEqual(guardedBase.findings, []);

  const mismatchedRoot = analyzeSource([
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'function handler(req) {',
    '  const file = path.resolve(assetRoot, req.params.file);',
    "  const otherRoot = path.resolve(assetRoot, 'public');",
    '  if (!file.startsWith(otherRoot + path.sep)) throw new Error("outside public root");',
    '  return fs.readFileSync(file);',
    '}'
  ].join('\n'), 'apps/api/src/wrong-root-guard.js');
  assert.deepEqual(mismatchedRoot.findings.map(item => item.ruleId), ['VSSEC-SAST-005']);
});

test('filesystem rule includes directory, copy and symlink path sinks', () => {
  const source = [
    "const fs = require('node:fs');",
    'function handler(req) {',
    '  fs.mkdirSync(req.params.directory, { recursive: true });',
    '  fs.copyFileSync(req.query.source, req.query.destination);',
    '  fs.symlinkSync(req.query.target, req.query.linkPath);',
    '}'
  ].join('\n');
  const result = analyzeSource(source, 'apps/api/src/filesystem-sinks.js');

  assert.deepEqual(result.findings.map(item => item.ruleId), [
    'VSSEC-SAST-005',
    'VSSEC-SAST-005',
    'VSSEC-SAST-005'
  ]);
  assert.deepEqual(result.findings.map(item => item.line), [3, 4, 5]);
});
