'use strict';

const path = require('node:path');
const acorn = require('acorn');
const {
  SCHEMA_VERSION,
  fingerprintFor,
  normalizeRepoPath,
  safePathForOutput,
  isTestFixturePath,
  getHeadRevision,
  scanWorkingTree,
  toSarif
} = require('./secret-scan');

const SCANNER_NAME = 'virgoscorpio-internal-js-sast';
const SCANNER_VERSION = '0.2.0';
const RULES_VERSION = '2026-12-06.2';
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const DEFAULT_MAX_NODES_PER_FILE = 100_000;
const DEFAULT_MAX_SOURCE_FILES = 2_000;
const MAX_FINDINGS = 5_000;
const MAX_RECORDED_SOURCES = 5;

const RULES = Object.freeze([
  Object.freeze({
    id: 'VSSEC-SAST-001',
    name: 'Dynamic JavaScript evaluation',
    description: 'A dynamic, non-literal value reaches a global JavaScript or node:vm code-evaluation API.',
    severity: 'high',
    confidence: 'medium'
  }),
  Object.freeze({
    id: 'VSSEC-SAST-002',
    name: 'Dynamic shell command execution',
    description: 'A dynamic command or argument reaches a child_process API that invokes a shell.',
    severity: 'high',
    confidence: 'medium'
  }),
  Object.freeze({
    id: 'VSSEC-SAST-003',
    name: 'Dynamic DOM HTML insertion',
    description: 'Dynamic data reaches a DOM HTML parsing sink; review its source and context-specific encoding.',
    severity: 'medium',
    confidence: 'low'
  })
]);

const RULE_BY_ID = new Map(RULES.map(rule => [rule.id, rule]));
const VM_MODULES = new Set(['node:vm', 'vm']);
const CHILD_PROCESS_MODULES = new Set(['node:child_process', 'child_process']);
const VM_EVALUATORS = new Set([
  'runInThisContext',
  'runInNewContext',
  'runInContext',
  'compileFunction'
]);
const SHELL_COMMAND_APIS = new Set(['exec', 'execSync']);
const SHELL_OPTION_APIS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync']);

function isAstNode(value) {
  return Boolean(value && typeof value === 'object' && typeof value.type === 'string');
}

function childNodes(node) {
  const children = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) children.push(item);
    } else if (isAstNode(value)) {
      children.push(value);
    }
  }
  return children;
}

function createScope(parent, type) {
  return {
    parent,
    type,
    bindings: new Set(),
    moduleBindings: new Map(),
    variableDeclarations: new Map()
  };
}

function addPatternBindings(scope, pattern) {
  if (!pattern || !scope) return;
  switch (pattern.type) {
    case 'Identifier':
      scope.bindings.add(pattern.name);
      return;
    case 'RestElement':
      addPatternBindings(scope, pattern.argument);
      return;
    case 'AssignmentPattern':
      addPatternBindings(scope, pattern.left);
      return;
    case 'ArrayPattern':
      for (const element of pattern.elements) addPatternBindings(scope, element);
      return;
    case 'ObjectPattern':
      for (const property of pattern.properties) {
        if (property.type === 'RestElement') addPatternBindings(scope, property.argument);
        else addPatternBindings(scope, property.value);
      }
      return;
    default:
      return;
  }
}

function nearestFunctionScope(scope) {
  let current = scope;
  while (current && current.type !== 'function' && current.type !== 'program') {
    current = current.parent;
  }
  return current || scope;
}

function resolveBinding(scope, name) {
  let current = scope;
  while (current) {
    if (current.bindings.has(name)) return current;
    current = current.parent;
  }
  return null;
}

function resolveModuleBinding(scope, name) {
  const bindingScope = resolveBinding(scope, name);
  return bindingScope ? bindingScope.moduleBindings.get(name) || null : null;
}

function addModuleBinding(scope, localName, moduleName, exportName = null) {
  if (!scope || !localName || !moduleName) return;
  scope.bindings.add(localName);
  scope.moduleBindings.set(localName, { moduleName, exportName });
}

function literalString(node) {
  return node && node.type === 'Literal' && typeof node.value === 'string'
    ? node.value : null;
}

function propertyName(member) {
  if (!member || member.type !== 'MemberExpression') return null;
  if (!member.computed && member.property.type === 'Identifier') return member.property.name;
  return literalString(member.property);
}

function requireModuleName(expression, scope) {
  if (!expression || expression.type !== 'CallExpression' ||
    expression.callee.type !== 'Identifier' ||
    expression.callee.name !== 'require' ||
    resolveBinding(scope, 'require')) return null;
  return literalString(expression.arguments[0]);
}

function registerRequireBindings(ast, scopeIndex, bindingScopeIndex, nodeLimit) {
  const stack = [ast];
  const candidateNodes = [];
  let visited = 0;
  while (stack.length) {
    const node = stack.pop();
    visited += 1;
    if (visited > nodeLimit) return { complete: false, visited, candidateNodes };
    if (node.type === 'CallExpression' || node.type === 'NewExpression' ||
      node.type === 'AssignmentExpression') candidateNodes.push(node);

    if (node.type === 'VariableDeclarator' && node.init) {
      const scope = scopeIndex.get(node);
      const bindingScope = bindingScopeIndex.get(node) || scope;
      const moduleName = requireModuleName(node.init, scope);
      if (moduleName) {
        if (node.id.type === 'Identifier') {
          addModuleBinding(bindingScope, node.id.name, moduleName);
        } else if (node.id.type === 'ObjectPattern') {
          for (const property of node.id.properties) {
            if (property.type === 'RestElement') continue;
            const importedName = property.computed
              ? literalString(property.key)
              : property.key.type === 'Identifier' ? property.key.name : property.key.value;
            const local = property.value.type === 'AssignmentPattern'
              ? property.value.left : property.value;
            if (local.type === 'Identifier' && typeof importedName === 'string') {
              addModuleBinding(bindingScope, local.name, moduleName, importedName);
            }
          }
        }
      }
    }

    stack.push(...childNodes(node));
  }
  return { complete: true, visited, candidateNodes };
}

function buildScopeIndex(ast, nodeLimit) {
  const rootScope = createScope(null, 'program');
  const scopeIndex = new WeakMap();
  const parentIndex = new WeakMap();
  const bindingScopeIndex = new WeakMap();
  const pendingBindings = [];
  const pendingVariableDeclarations = [];
  const pendingModuleBindings = [];
  const stack = [{ node: ast, parentScope: rootScope, parentNode: null }];
  let visited = 0;

  // First create scopes and record declarations. Bindings are applied only after
  // the full scope tree is known so declarations later in a block still shadow
  // global names and require aliases at earlier source locations.
  while (stack.length) {
    const entry = stack.pop();
    const node = entry.node;
    const parentScope = entry.parentScope;
    if (entry.parentNode) parentIndex.set(node, entry.parentNode);
    visited += 1;
    if (visited > nodeLimit) return { complete: false, visited, scopeIndex };

    let scope = parentScope;
    const functionNode = node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression';

    if (node.type === 'Program') {
      scope = rootScope;
    } else if (functionNode) {
      scope = createScope(parentScope, 'function');
      if (node.type === 'FunctionDeclaration' && node.id) {
        pendingBindings.push({ scope: parentScope, pattern: node.id });
      } else if (node.id) {
        scope.bindings.add(node.id.name);
      }
      for (const parameter of node.params) addPatternBindings(scope, parameter);
    } else if (node.type === 'BlockStatement' ||
      node.type === 'CatchClause' ||
      node.type === 'ForStatement' ||
      node.type === 'ForInStatement' ||
      node.type === 'ForOfStatement' ||
      node.type === 'SwitchStatement') {
      scope = createScope(parentScope, 'block');
      if (node.type === 'CatchClause') addPatternBindings(scope, node.param);
    } else if (node.type === 'ClassExpression') {
      scope = createScope(parentScope, 'class');
      if (node.id) scope.bindings.add(node.id.name);
    } else if (node.type === 'ClassDeclaration' && node.id) {
      pendingBindings.push({ scope: parentScope, pattern: node.id });
    }

    scopeIndex.set(node, scope);

    if (node.type === 'VariableDeclaration') {
      const targetScope = node.kind === 'var' ? nearestFunctionScope(scope) : scope;
      for (const declaration of node.declarations) {
        pendingBindings.push({ scope: targetScope, pattern: declaration.id });
        pendingVariableDeclarations.push({
          scope: targetScope,
          declaration,
          kind: node.kind
        });
        bindingScopeIndex.set(declaration, targetScope);
      }
    } else if (node.type === 'ImportDeclaration') {
      const moduleName = literalString(node.source);
      for (const specifier of node.specifiers) {
        if (!moduleName) continue;
        const exportName = specifier.type === 'ImportNamespaceSpecifier'
          ? null
          : specifier.type === 'ImportDefaultSpecifier'
            ? 'default'
            : specifier.imported.name || specifier.imported.value;
        pendingModuleBindings.push({
          scope,
          localName: specifier.local.name,
          moduleName,
          exportName
        });
      }
    }

    const children = childNodes(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index], parentScope: scope, parentNode: node });
    }
  }

  for (const declaration of pendingBindings) {
    addPatternBindings(declaration.scope, declaration.pattern);
  }
  for (const binding of pendingModuleBindings) {
    addModuleBinding(binding.scope, binding.localName, binding.moduleName, binding.exportName);
  }
  for (const entry of pendingVariableDeclarations) {
    if (entry.declaration.id.type !== 'Identifier') continue;
    const name = entry.declaration.id.name;
    const declarations = entry.scope.variableDeclarations.get(name) || [];
    declarations.push({ kind: entry.kind, init: entry.declaration.init });
    entry.scope.variableDeclarations.set(name, declarations);
  }

  const requireBindings = registerRequireBindings(ast, scopeIndex, bindingScopeIndex, nodeLimit);
  return {
    complete: requireBindings.complete,
    visited: visited + requireBindings.visited,
    scopeIndex,
    parentIndex,
    candidateNodes: requireBindings.candidateNodes || [],
    bindingScopeIndex
  };
}

function unwrapChain(node) {
  return node && node.type === 'ChainExpression' ? node.expression : node;
}

function resolveApi(callee, scope) {
  const target = unwrapChain(callee);
  if (!target) return null;

  if (target.type === 'Identifier') {
    const binding = resolveModuleBinding(scope, target.name);
    return binding && binding.exportName
      ? { moduleName: binding.moduleName, name: binding.exportName }
      : null;
  }

  if (target.type !== 'MemberExpression') return null;
  const name = propertyName(target);
  if (!name) return null;

  if (target.object.type === 'Identifier') {
    const binding = resolveModuleBinding(scope, target.object.name);
    if (binding && binding.exportName === null) {
      return { moduleName: binding.moduleName, name };
    }
  }

  const directModule = requireModuleName(target.object, scope);
  return directModule ? { moduleName: directModule, name } : null;
}

function isStaticExpression(node) {
  if (!node) return true;
  switch (node.type) {
    case 'Literal':
      return true;
    case 'TemplateLiteral':
      return node.expressions.length === 0;
    case 'UnaryExpression':
      return isStaticExpression(node.argument);
    case 'BinaryExpression':
      return isStaticExpression(node.left) && isStaticExpression(node.right);
    case 'ArrayExpression':
      return node.elements.every(element =>
        element === null || (element.type !== 'SpreadElement' && isStaticExpression(element)));
    case 'ObjectExpression':
      return node.properties.every(property =>
        property.type === 'Property' &&
        !property.computed &&
        isStaticExpression(property.value));
    case 'ParenthesizedExpression':
      return isStaticExpression(node.expression);
    default:
      return false;
  }
}

function hasDynamicArgument(node) {
  return Boolean(node && node.arguments && node.arguments.some(argument =>
    argument.type === 'SpreadElement' || !isStaticExpression(argument)));
}

function isGlobalObjectMember(callee, scope, member) {
  const target = unwrapChain(callee);
  if (!target || target.type !== 'MemberExpression' || propertyName(target) !== member) return false;
  const object = target.object;
  return object.type === 'Identifier' &&
    ['globalThis', 'global', 'window', 'self'].includes(object.name) &&
    !resolveBinding(scope, object.name);
}

function shellOptionEnabled(args) {
  const optionsIndex = args[1] && args[1].type === 'ObjectExpression' ? 1 : 2;
  const options = args[optionsIndex];
  if (!options || options.type !== 'ObjectExpression') return false;
  return options.properties.some(property =>
    property.type === 'Property' &&
    !property.computed &&
    property.key.type === 'Identifier' &&
    property.key.name === 'shell' &&
    property.value.type === 'Literal' &&
    property.value.value === true);
}

function hasDynamicShellInput(args) {
  if (!args.length) return false;
  if (!isStaticExpression(args[0])) return true;
  const commandArgs = args[1];
  if (!commandArgs) return false;
  if (commandArgs.type === 'ArrayExpression') {
    return commandArgs.elements.some(argument =>
      argument === null || argument.type === 'SpreadElement' || !isStaticExpression(argument));
  }
  return !isStaticExpression(commandArgs);
}

function isMemberProperty(node, objectName, property) {
  return Boolean(node && node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' && node.object.name === objectName &&
    propertyName(node) === property);
}

function isDescendantOf(node, ancestor, parentIndex) {
  let current = node;
  while (current) {
    if (current === ancestor) return true;
    current = parentIndex.get(current) || null;
  }
  return false;
}

function getUniqueVariableDeclaration(scope, name) {
  const bindingScope = resolveBinding(scope, name);
  if (!bindingScope) return null;
  const declarations = bindingScope.variableDeclarations.get(name) || [];
  if (declarations.length !== 1) return null;
  return { bindingScope, ...declarations[0] };
}

function isReviewedMathRenderHtml(node, context = {}) {
  if (!context.scopeIndex || !context.parentIndex || !Array.isArray(context.candidateNodes)) return false;
  if (normalizeRepoPath(context.repoPath) !== 'apps/admin/assets/platform.js') return false;
  if (node.type !== 'AssignmentExpression' || node.operator !== '=') return false;
  if (!node.left || node.left.type !== 'MemberExpression' || propertyName(node.left) !== 'innerHTML' ||
    node.left.object.type !== 'Identifier' || node.left.object.name !== 'output') return false;
  if (!isMemberProperty(node.right, 'data', 'html')) return false;

  const declaration = getUniqueVariableDeclaration(context.scopeIndex.get(node), 'data');
  if (!declaration || declaration.kind !== 'const' || !declaration.init ||
    declaration.init.type !== 'AwaitExpression') return false;
  const request = declaration.init.argument;
  if (!request || request.type !== 'CallExpression' ||
    request.callee.type !== 'Identifier' || request.callee.name !== 'json' ||
    literalString(request.arguments[0]) !== '/api/v1/math/render') return false;

  let guarded = false;
  let current = context.parentIndex.get(node);
  while (current) {
    if (current.type === 'IfStatement' &&
      isMemberProperty(current.test, 'data', 'rendered') &&
      resolveBinding(context.scopeIndex.get(current), 'data') === declaration.bindingScope &&
      isDescendantOf(node, current.consequent, context.parentIndex)) {
      guarded = true;
      break;
    }
    current = context.parentIndex.get(current) || null;
  }
  if (!guarded) return false;

  // Do not trust the reviewed response if this local data.html value is rewritten.
  for (const candidate of context.candidateNodes) {
    if (candidate === node || candidate.type !== 'AssignmentExpression') continue;
    if (isMemberProperty(candidate.left, 'data', 'html') &&
      resolveBinding(context.scopeIndex.get(candidate), 'data') === declaration.bindingScope) return false;
  }
  return true;
}

function detectDomFinding(node, scope, context = {}) {
  if (node.type === 'AssignmentExpression') {
    const left = node.left;
    if (left && left.type === 'MemberExpression' &&
      ['innerHTML', 'outerHTML'].includes(propertyName(left)) &&
      !isStaticExpression(node.right) && !isReviewedMathRenderHtml(node, context)) {
      return {
        ruleId: 'VSSEC-SAST-003',
        line: node.loc.start.line,
        message: 'Dynamic data reaches a DOM HTML parsing property; review its source and context-specific encoding.'
      };
    }
    return null;
  }

  if (node.type !== 'CallExpression') return null;
  const callee = unwrapChain(node.callee);
  if (callee.type !== 'MemberExpression') return null;
  const method = propertyName(callee);

  if (method === 'insertAdjacentHTML' && node.arguments[1] &&
    !isStaticExpression(node.arguments[1])) {
    return {
      ruleId: 'VSSEC-SAST-003',
      line: node.loc.start.line,
      message: 'Dynamic data reaches insertAdjacentHTML; review its source and context-specific encoding.'
    };
  }

  if (['write', 'writeln'].includes(method) &&
    callee.object.type === 'Identifier' && callee.object.name === 'document' &&
    !resolveBinding(scope, 'document') && hasDynamicArgument(node)) {
    return {
      ruleId: 'VSSEC-SAST-003',
      line: node.loc.start.line,
      message: 'Dynamic data reaches document.write; review its source and context-specific encoding.'
    };
  }
  return null;
}

function detectNodeFinding(node, scope, context = {}) {
  const domFinding = detectDomFinding(node, scope, context);
  if (domFinding) return domFinding;
  if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return null;
  const callee = unwrapChain(node.callee);

  if (node.type === 'CallExpression' && callee.type === 'Identifier') {
    if (callee.name === 'eval' && !resolveBinding(scope, 'eval') && hasDynamicArgument(node)) {
      return {
        ruleId: 'VSSEC-SAST-001',
        line: node.loc.start.line,
        message: 'Potential dynamic JavaScript evaluation with a non-literal input.'
      };
    }
  }

  if ((node.type === 'CallExpression' || node.type === 'NewExpression') &&
    callee.type === 'Identifier' &&
    callee.name === 'Function' &&
    !resolveBinding(scope, 'Function') &&
    hasDynamicArgument(node)) {
    return {
      ruleId: 'VSSEC-SAST-001',
      line: node.loc.start.line,
      message: 'Potential dynamic Function-constructor evaluation with a non-literal input.'
    };
  }

  if ((node.type === 'CallExpression' || node.type === 'NewExpression') &&
    (isGlobalObjectMember(callee, scope, 'eval') ||
      isGlobalObjectMember(callee, scope, 'Function')) &&
    hasDynamicArgument(node)) {
    return {
      ruleId: 'VSSEC-SAST-001',
      line: node.loc.start.line,
      message: 'Potential dynamic evaluation through a global object with a non-literal input.'
    };
  }

  const api = resolveApi(callee, scope);
  if (api && VM_MODULES.has(api.moduleName)) {
    const isVmEvaluator = VM_EVALUATORS.has(api.name) ||
      (node.type === 'NewExpression' && api.name === 'Script');
    if (isVmEvaluator && hasDynamicArgument(node)) {
      return {
        ruleId: 'VSSEC-SAST-001',
        line: node.loc.start.line,
        message: 'Potential dynamic code evaluation through node:vm with a non-literal input.'
      };
    }
  }

  if (api && CHILD_PROCESS_MODULES.has(api.moduleName)) {
    if (SHELL_COMMAND_APIS.has(api.name) && !isStaticExpression(node.arguments[0])) {
      return {
        ruleId: 'VSSEC-SAST-002',
        line: node.loc.start.line,
        message: 'A non-literal command reaches a child_process shell-execution API.'
      };
    }

    if (SHELL_OPTION_APIS.has(api.name) &&
      shellOptionEnabled(node.arguments) &&
      hasDynamicShellInput(node.arguments)) {
      return {
        ruleId: 'VSSEC-SAST-002',
        line: node.loc.start.line,
        message: 'Dynamic command input reaches a child_process API configured with shell: true.'
      };
    }
  }

  return null;
}

function parseJavaScript(source, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (['.ts', '.tsx', '.jsx'].includes(extension)) {
    return { ok: false, unsupported: true, errorCode: 'UNSUPPORTED_LANGUAGE_SYNTAX' };
  }

  const sourceTypes = extension === '.mjs'
    ? ['module']
    : extension === '.cjs' ? ['script'] : ['script', 'module'];

  let lastError = null;
  for (const sourceType of sourceTypes) {
    try {
      return {
        ok: true,
        sourceType,
        ast: acorn.parse(source, {
          ecmaVersion: 'latest',
          sourceType,
          locations: true,
          allowHashBang: true,
          allowReturnOutsideFunction: sourceType === 'script'
        })
      };
    } catch (error) {
      lastError = error;
    }
  }

  return {
    ok: false,
    unsupported: false,
    errorCode: 'JAVASCRIPT_PARSE_ERROR',
    error: lastError
  };
}

function addFinding(findings, ruleId, repoPath, line, source, message = null) {
  const rule = RULE_BY_ID.get(ruleId);
  if (!rule) return;
  const safePath = safePathForOutput(normalizeRepoPath(repoPath));
  const fingerprint = fingerprintFor(ruleId, repoPath, line);
  const existing = findings.get(fingerprint);

  if (!existing) {
    if (findings.size >= MAX_FINDINGS) {
      findings.overflow = true;
      return;
    }
    findings.set(fingerprint, {
      ruleId,
      title: rule.name,
      severity: rule.severity,
      confidence: rule.confidence,
      path: safePath,
      line,
      fingerprint,
      message: message || rule.description,
      sources: [{ kind: source.kind, revision: source.revision || null }]
    });
    return;
  }

  const sourceKey = JSON.stringify(source || {});
  if (!existing.sources.some(item => JSON.stringify(item) === sourceKey) &&
    existing.sources.length < MAX_RECORDED_SOURCES) {
    existing.sources.push({ kind: source.kind, revision: source.revision || null });
  }
}

function isCandidatePath(repoPath) {
  if (isTestFixturePath(repoPath)) return false;
  return /\.(?:[cm]?js|jsx|tsx?)$/i.test(repoPath);
}

function isSupportedJavaScriptPath(repoPath) {
  return /\.(?:[cm]?js)$/i.test(repoPath);
}

function analyzeSource(source, repoPath, options = {}) {
  const nodeLimit = Number.isInteger(options.maxNodesPerFile) && options.maxNodesPerFile > 0
    ? options.maxNodesPerFile : DEFAULT_MAX_NODES_PER_FILE;
  const parsed = parseJavaScript(String(source), repoPath);
  if (!parsed.ok) {
    return {
      complete: false,
      unsupported: parsed.unsupported,
      errorCode: parsed.errorCode,
      findings: [],
      nodesVisited: 0,
      sourceType: null
    };
  }

  const scope = buildScopeIndex(parsed.ast, nodeLimit);
  if (!scope.complete) {
    return {
      complete: false,
      unsupported: false,
      errorCode: 'AST_NODE_LIMIT_REACHED',
      findings: [],
      nodesVisited: scope.visited,
      sourceType: parsed.sourceType
    };
  }

  const findings = [];
  for (const node of scope.candidateNodes) {
    const finding = detectNodeFinding(node, scope.scopeIndex.get(node), {
      repoPath,
      scopeIndex: scope.scopeIndex,
      parentIndex: scope.parentIndex,
      candidateNodes: scope.candidateNodes
    });
    if (finding) findings.push(finding);
  }
  findings.sort((left, right) => left.line - right.line || left.ruleId.localeCompare(right.ruleId));

  return {
    complete: true,
    unsupported: false,
    errorCode: null,
    findings,
    nodesVisited: scope.visited,
    sourceType: parsed.sourceType
  };
}

function finalizeFindings(findings) {
  return [...findings.values()]
    .sort((left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.ruleId.localeCompare(right.ruleId))
    .slice(0, MAX_FINDINGS);
}

function scanRepository(root = process.cwd(), configuration = {}) {
  const resolvedRoot = path.resolve(root);
  const maxFileBytes = Number.isInteger(configuration.maxFileBytes) && configuration.maxFileBytes > 0
    ? configuration.maxFileBytes : DEFAULT_MAX_FILE_BYTES;
  const maxNodesPerFile = Number.isInteger(configuration.maxNodesPerFile) && configuration.maxNodesPerFile > 0
    ? configuration.maxNodesPerFile : DEFAULT_MAX_NODES_PER_FILE;
  const maxSourceFiles = Number.isInteger(configuration.maxSourceFiles) && configuration.maxSourceFiles > 0
    ? configuration.maxSourceFiles : DEFAULT_MAX_SOURCE_FILES;

  const sourceRevision = getHeadRevision(resolvedRoot);
  const findings = new Map();
  const parser = {
    name: 'acorn',
    version: acorn.version,
    filesParsed: 0,
    parseErrors: 0,
    unsupportedFiles: 0,
    nodeLimitFiles: 0,
    sourceLimitFiles: 0,
    nodesVisited: 0,
    maximumNodesPerFile: maxNodesPerFile,
    maximumSourceFiles: maxSourceFiles
  };

  const workingTree = scanWorkingTree(resolvedRoot, findings, maxFileBytes, {
    shouldScanPath: isCandidatePath,
    scanFile(content, repoPath, source) {
      if (!isSupportedJavaScriptPath(repoPath)) {
        parser.unsupportedFiles += 1;
        return;
      }
      if (parser.filesParsed >= maxSourceFiles) {
        parser.sourceLimitFiles += 1;
        return;
      }

      const result = analyzeSource(content, repoPath, { maxNodesPerFile });
      parser.filesParsed += 1;
      parser.nodesVisited += result.nodesVisited;
      if (result.unsupported) parser.unsupportedFiles += 1;
      if (result.errorCode === 'JAVASCRIPT_PARSE_ERROR') parser.parseErrors += 1;
      if (result.errorCode === 'AST_NODE_LIMIT_REACHED') parser.nodeLimitFiles += 1;

      for (const finding of result.findings) {
        addFinding(findings, finding.ruleId, repoPath, finding.line, source, finding.message);
      }
    }
  });

  const findingsTruncated = findings.overflow === true || findings.size > MAX_FINDINGS;
  const parserComplete = parser.parseErrors === 0 &&
    parser.unsupportedFiles === 0 &&
    parser.nodeLimitFiles === 0 &&
    parser.sourceLimitFiles === 0;
  const complete = workingTree.complete && parserComplete && !findingsTruncated;
  if (!parserComplete) {
    workingTree.complete = false;
    workingTree.errorCode = 'SAST_PARSER_COVERAGE_INCOMPLETE';
  }
  const finalized = finalizeFindings(findings);

  return {
    schemaVersion: SCHEMA_VERSION,
    scanner: {
      name: SCANNER_NAME,
      version: SCANNER_VERSION,
      rulesVersion: RULES_VERSION,
      parser: { name: 'Acorn', version: acorn.version }
    },
    sourceRevision,
    status: !complete ? 'PARTIAL' : finalized.length ? 'FINDINGS' : 'CLEAN',
    coverage: {
      complete,
      workingTree,
      parser,
      findingsTruncated,
      maximumFindings: MAX_FINDINGS
    },
    findings: finalized
  };
}

function parseArguments(argv) {
  const options = {
    root: process.cwd(),
    format: 'json',
    maxFileBytes: DEFAULT_MAX_FILE_BYTES,
    maxNodesPerFile: DEFAULT_MAX_NODES_PER_FILE
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--root') {
      options.root = argv[++index];
    } else if (argument.startsWith('--root=')) {
      options.root = argument.slice('--root='.length);
    } else if (argument === '--format') {
      options.format = argv[++index];
    } else if (argument.startsWith('--format=')) {
      options.format = argument.slice('--format='.length);
    } else if (argument === '--max-file-bytes') {
      options.maxFileBytes = Number(argv[++index]);
    } else if (argument.startsWith('--max-file-bytes=')) {
      options.maxFileBytes = Number(argument.slice('--max-file-bytes='.length));
    } else if (argument === '--max-nodes-per-file') {
      options.maxNodesPerFile = Number(argv[++index]);
    } else if (argument.startsWith('--max-nodes-per-file=')) {
      options.maxNodesPerFile = Number(argument.slice('--max-nodes-per-file='.length));
    } else {
      throw new Error('Unknown SAST scanner option: ' + argument);
    }
  }

  if (!['json', 'sarif'].includes(options.format)) throw new Error('Format must be json or sarif.');
  if (!Number.isInteger(options.maxFileBytes) || options.maxFileBytes < 1) {
    throw new Error('Maximum file size must be a positive integer.');
  }
  if (!Number.isInteger(options.maxNodesPerFile) || options.maxNodesPerFile < 1) {
    throw new Error('Maximum AST nodes per file must be a positive integer.');
  }
  if (typeof options.root !== 'string' || !options.root.trim()) {
    throw new Error('Repository root is required.');
  }
  return options;
}

function renderHelp() {
  return [
    'VirgoScorpio Hub internal JavaScript SAST scanner',
    '',
    'Usage:',
    '  node scripts/security/sast-scan.js [--format json|sarif]',
    '      [--root PATH] [--max-file-bytes N] [--max-nodes-per-file N]',
    '',
    'The scanner is read-only. It emits redacted finding metadata and PARTIAL coverage for unsupported syntax.',
    'The initial rules cover dynamic evaluation, shell execution, and DOM HTML insertion.',
    'Exit codes: 0 = clean and complete; 1 = findings; 2 = incomplete/error.',
    ''
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write('Internal JavaScript SAST scanner: ' + error.message + '\n');
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    process.stdout.write(renderHelp());
    return;
  }

  const report = scanRepository(options.root, options);
  const output = options.format === 'sarif'
    ? toSarif(report, {
      rules: RULES,
      scannerName: SCANNER_NAME,
      scannerVersion: SCANNER_VERSION,
      automationId: 'virgoscorpio.internal-js-sast/v1'
    })
    : report;
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');

  if (report.status === 'PARTIAL') process.exitCode = 2;
  else if (report.findings.length) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = {
  SCANNER_NAME,
  SCANNER_VERSION,
  RULES_VERSION,
  RULES,
  analyzeSource,
  parseJavaScript,
  buildScopeIndex,
  detectNodeFinding,
  scanRepository,
  toSarif,
  parseArguments,
  renderHelp,
  main
};
