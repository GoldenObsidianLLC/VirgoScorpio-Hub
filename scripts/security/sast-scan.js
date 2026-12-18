'use strict';

const path = require('node:path');
const acorn = require('acorn');
const babelParser = require('@babel/parser');
const BABEL_PARSER_VERSION = require('@babel/parser/package.json').version;
const {
  SCHEMA_VERSION,
  fingerprintFor,
  normalizeRepoPath,
  safePathForOutput,
  isTestFixturePath,
  getHeadRevision,
  scanWorkingTree,
  toSarif: toSharedSarif
} = require('./secret-scan');

const SCANNER_NAME = 'virgoscorpio-internal-js-sast';
const SCANNER_VERSION = '0.6.9';
const RULES_VERSION = '2026-12-18.2';
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const DEFAULT_MAX_NODES_PER_FILE = 100_000;
const DEFAULT_MAX_SOURCE_FILES = 2_000;
const MAX_FINDINGS = 5_000;
const MAX_RECORDED_SOURCES = 5;
const MAX_RECORDED_EXPRESSION_LIMIT_PATHS = 50;
const MAX_REQUEST_SOURCE_EXPRESSION_NODES = 128;
const MAX_REQUEST_SOURCE_EXPRESSION_DEPTH = 12;
const MAX_HTTP_OPTIONS_ANALYSIS_DEPTH = 8;

class ExpressionAnalysisLimitError extends Error {
  constructor(limitName, maximum) {
    super('SAST expression analysis reached the ' + limitName + ' bound (' + maximum + ').');
    this.name = 'ExpressionAnalysisLimitError';
    this.limitName = limitName;
    this.maximum = maximum;
  }
}

function enforceExpressionLimit(value, maximum, limitName) {
  if (value > maximum) throw new ExpressionAnalysisLimitError(limitName, maximum);
}

function defineRule(rule) {
  return Object.freeze({
    ...rule,
    sources: Object.freeze([...rule.sources]),
    sinks: Object.freeze([...rule.sinks]),
    safeWrappers: Object.freeze([...rule.safeWrappers]),
    references: Object.freeze([...rule.references]),
    limitations: Object.freeze([...rule.limitations])
  });
}

const RULES = Object.freeze([
  defineRule({
    id: 'VSSEC-SAST-001',
    name: 'Dynamic JavaScript evaluation',
    description: 'A dynamic, non-literal value reaches a global JavaScript or node:vm code-evaluation API.',
    owner: 'security-toolchain-maintainers',
    threat: 'Untrusted or dynamically constructed input may be executed as JavaScript with the privileges of the current process or page.',
    sources: ['Non-literal expressions passed to global eval, Function constructors/calls, or node:vm execution APIs.'],
    sinks: ['Unshadowed global eval and Function.', 'Imported node:vm run/compile APIs and vm.Script construction.'],
    safeWrappers: ['Member methods named eval on unrelated objects, including Redis client.eval.', 'Locally shadowed eval, Function, globalThis, global, window or self bindings.', 'Literal-only evaluator inputs.'],
    severity: 'high',
    severityRationale: 'High impact because evaluated code inherits the caller execution context; medium confidence reflects syntax-only callee resolution, not source provenance.',
    confidence: 'medium',
    references: ['https://cwe.mitre.org/data/definitions/95.html'],
    limitations: ['No interprocedural taint analysis or source provenance.', 'Only unique, single-declaration const aliases directly initialized from an unshadowed global evaluator or its global-object member are followed, to a maximum of four alias hops. Global-object identifiers may themselves be followed through unique, single-declaration const aliases to an unshadowed globalThis/global/window/self root, also bounded to four hops. Mutable aliases, reassignment, duplicate declarations, reflective/dynamic property access and arbitrary helper flows are not modeled.', 'Literal-only inputs are treated as static regardless of whether their contents are semantically safe.'],
    firstSupportedVersion: '0.1.0'
  }),
  defineRule({
    id: 'VSSEC-SAST-002',
    name: 'Dynamic shell command execution',
    description: 'A dynamic command or argument reaches a child_process API that invokes a shell.',
    owner: 'security-toolchain-maintainers',
    threat: 'Dynamic command construction may allow operating-system command injection or unintended command execution.',
    sources: ['Non-literal command strings passed to child_process.exec/execSync.', 'Non-literal command or argument values passed to spawn/spawnSync/execFile/execFileSync when shell is explicitly true.'],
    sinks: ['Imported CommonJS/ESM child_process exec, execSync, spawn, spawnSync, execFile and execFileSync APIs.'],
    safeWrappers: ['Existing process wrappers with shell:false.', 'Static command strings and static argument arrays.', 'Unrelated same-name methods and locally shadowed require/module bindings.'],
    severity: 'high',
    severityRationale: 'High impact because shell execution can grant arbitrary command behavior; medium confidence because API identity and shell configuration are resolved but command-building helpers are not followed.',
    confidence: 'medium',
    references: ['https://cwe.mitre.org/data/definitions/78.html'],
    limitations: ['Does not model command taint through arbitrary helpers, mutable aliases or template factories.', 'Does not analyze executable-path provenance when shell execution is not enabled.', 'Only inline object literals and unshadowed Object.freeze-wrapped object literals bound to a unique const are resolved as shell options; mutable option-object aliases and other factories and runtime monkey-patching of Object.freeze are not modeled.'],
    firstSupportedVersion: '0.1.0'
  }),
  defineRule({
    id: 'VSSEC-SAST-003',
    name: 'Dynamic DOM HTML insertion',
    description: 'Dynamic data reaches a DOM HTML parsing sink; review its source and context-specific encoding.',
    owner: 'security-toolchain-maintainers',
    threat: 'Untrusted content inserted into HTML parsing sinks may execute script or alter document structure.',
    sources: ['Non-literal right-hand-side expressions and non-literal HTML insertion arguments.'],
    sinks: ['innerHTML and outerHTML assignments.', 'insertAdjacentHTML content argument.', 'Unshadowed global document.write and document.writeln.'],
    safeWrappers: ['textContent assignments.', 'Static string/template HTML.', 'The exact reviewed math-render response and rendered-branch contract in apps/admin/assets/platform.js, backed by server-side formula validation, bounded KaTeX configuration and escaped fallback.'],
    severity: 'medium',
    severityRationale: 'Medium impact because dynamic HTML parsing creates an injection boundary; low confidence because the rule is sink-oriented and does not classify DOM receiver types or trace all input sources.',
    confidence: 'low',
    references: ['https://cwe.mitre.org/data/definitions/79.html'],
    limitations: ['No interprocedural taint analysis or input-source classification.', 'Custom objects with similarly named properties/methods may produce false positives.', 'The math-render exception is intentionally tied to an exact route, binding and guard shape and may require review when that path changes.'],
    firstSupportedVersion: '0.2.0'
  }),
  defineRule({
    id: 'VSSEC-SAST-004',
    name: 'Request-derived outbound HTTP destination',
    description: 'A URL derived from an HTTP request reaches an outbound fetch or Node HTTP request sink.',
    owner: 'security-toolchain-maintainers',
    threat: 'Caller-controlled URL or host data may cause a server-side request to unintended internal or external destinations.',
    sources: ['req/request function parameters through body, query, params, headers, url, originalUrl, href, host, hostname, origin or protocol fields.', 'Unique local const aliases of recognized request-derived values.'],
    sinks: ['Unshadowed server-side global fetch.', 'Imported node:http/node:https request and get APIs, including hostname, host, protocol, port and socketPath destination options.'],
    safeWrappers: ['Static absolute URLs.', 'Configured endpoint values not derived from recognized request parameters.', 'The existing cloudEndpointAllowed policy, fixed provider origins and OIDC redirect:error behavior remain separate application controls, not blanket scanner suppressions.', 'Lexically shadowed fetch identifiers and browser asset files.'],
    severity: 'high',
    severityRationale: 'High impact because a request-controlled destination can expose server-side network reachability; medium confidence because only a bounded set of parameter names, request fields, aliases and sinks is modeled.',
    confidence: 'medium',
    references: ['https://cwe.mitre.org/data/definitions/918.html'],
    limitations: ['No arbitrary interprocedural parameter/return flow, mutable alias or cross-service tracking. Direct object destructuring is followed only when its initializer is a recognized request object/property; dynamic computed keys, default-value expressions, rest patterns and array destructuring are not modeled.', 'Does not cover every HTTP library, injected fetchImpl transport, or custom network client.', 'Recognized request parameter names and source properties are deliberately finite; unrecognized shapes may be missed.'],
    firstSupportedVersion: '0.3.0'
  }),
  defineRule({
    id: 'VSSEC-SAST-005',
    name: 'Request-derived filesystem path',
    description: 'A path derived from an HTTP request reaches a filesystem API; verify canonical-root containment and path validation.',
    owner: 'security-toolchain-maintainers',
    threat: 'Caller-controlled path segments may escape an authorized storage root or select unintended filesystem objects.',
    sources: ['req/request function parameters through body, query, params, headers, url, originalUrl, href, host, hostname, origin or protocol fields.', 'Unique local const aliases and path-builder expressions rooted in recognized request-derived values.'],
    sinks: ['Node fs and fs/promises read, write, delete, open, stream, copy, rename, directory, link, permission, metadata and path-inspection APIs.', 'Both source and destination path arguments for copy, rename, link and symlink operations.'],
    safeWrappers: ['Static configuration paths and generated storage-key flows not rooted in recognized request fields.', 'The narrow same-block fail-closed startsWith(root + path.sep) guard only when its root structurally matches the path.resolve base for the exact file path.'],
    severity: 'high',
    severityRationale: 'High impact because path escape can expose or modify files outside an authorized root; low confidence because the rule follows only a limited syntactic source chain and cannot establish filesystem or symlink semantics.',
    confidence: 'low',
    references: ['https://cwe.mitre.org/data/definitions/22.html', 'https://cwe.mitre.org/data/definitions/73.html'],
    limitations: ['No arbitrary helper/return flow, mutable aliases or path values across services. Direct object destructuring is followed only when its initializer is a recognized request object/property; dynamic computed keys, default-value expressions, rest patterns and array destructuring are not modeled.', 'The matching-root exception is a lexical string-prefix guard, not proof of symlink-safe containment.', 'realpath/lstat/symlink semantics, platform-specific filesystem behavior and custom filesystem clients are not modeled.'],
    firstSupportedVersion: '0.5.0'
  }),
  defineRule({
    id: 'VSSEC-SAST-006',
    name: 'Library mutation authorization callback',
    description: 'A site-scoped library store mutation must use the reviewed transaction-bound library:manage authorization callback.',
    owner: 'security-toolchain-maintainers',
    threat: 'A library write reachable without transaction-bound site capability revalidation may allow stale or unauthorized access to mutate another site’s assets.',
    sources: ['The authenticated actor and route site identifier in apps/api/src/library-routes.js.'],
    sinks: ['libraryStore.upload, updateMetadata, replaceVersion, createVariant, markOptimization and delete calls in apps/api/src/library-routes.js.'],
    safeWrappers: ['The exact libraryMutationAuthorization(ctx, siteId) callback, returning queryable => assertLibraryCapability(ctx, queryable, siteId), where assertLibraryCapability delegates to ctx.assertSiteCapabilityInTransaction with ctx.actor.user.id and library:manage.'],
    severity: 'high',
    severityRationale: 'High impact because the route mutates site-scoped assets; medium confidence reflects an intentionally narrow, exact-module syntactic contract rather than general authorization or call-graph analysis.',
    confidence: 'medium',
    references: ['https://cwe.mitre.org/data/definitions/862.html'],
    limitations: ['Only the exact API library route module and six enumerated libraryStore mutation methods are modeled.', 'Requires a direct object-literal options argument and the exact reviewed helper syntax; aliases, spreads, wrappers, alternate adapters and indirect calls are not followed.', 'Does not analyze the implementation of assertSiteCapabilityInTransaction, route membership semantics, other route families, or general tenant authorization.', 'A changed helper shape intentionally fails closed and may require a reviewed rule update; this is not a general authorization proof.'],
    firstSupportedVersion: '0.6.7'
  })
]);

const RULE_BY_ID = new Map(RULES.map(rule => [rule.id, rule]));
const OUTBOUND_HTTP_DESTINATION_PROPERTIES = new Set(['hostname', 'host', 'protocol', 'port', 'socketPath']);
const VM_MODULES = new Set(['node:vm', 'vm']);
const CHILD_PROCESS_MODULES = new Set(['node:child_process', 'child_process']);
const OUTBOUND_HTTP_MODULES = new Set(['node:http', 'http', 'node:https', 'https']);
const OUTBOUND_HTTP_APIS = new Set(['request', 'get']);
const REQUEST_SOURCE_PROPERTIES = new Set([
  'body', 'query', 'params', 'headers', 'url', 'originalUrl', 'href',
  'host', 'hostname', 'origin', 'protocol'
]);
const FILESYSTEM_MODULES = new Set(['node:fs', 'fs', 'node:fs/promises', 'fs/promises']);
const FILESYSTEM_PATH_SINKS = new Set([
  'readFile', 'readFileSync', 'writeFile', 'writeFileSync',
  'appendFile', 'appendFileSync', 'unlink', 'unlinkSync', 'rm', 'rmSync',
  'open', 'openSync', 'createReadStream', 'createWriteStream',
  'copyFile', 'copyFileSync', 'rename', 'renameSync',
  'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'rmdir', 'rmdirSync',
  'opendir', 'opendirSync', 'truncate', 'truncateSync',
  'chmod', 'chmodSync', 'chown', 'chownSync',
  'utimes', 'utimesSync', 'lutimes', 'lutimesSync',
  'link', 'linkSync', 'symlink', 'symlinkSync',
  'realpath', 'realpathSync', 'watch', 'watchFile', 'unwatchFile',
  'stat', 'statSync', 'lstat', 'lstatSync', 'access', 'accessSync'
]);
const VM_EVALUATORS = new Set([
  'runInThisContext',
  'runInNewContext',
  'runInContext',
  'compileFunction'
]);
const SHELL_COMMAND_APIS = new Set(['exec', 'execSync']);
const SHELL_OPTION_APIS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync']);
const LIBRARY_MUTATION_METHODS = new Set([
  'upload', 'updateMetadata', 'replaceVersion', 'createVariant', 'markOptimization', 'delete'
]);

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
    parameterNames: new Set(),
    moduleBindings: new Map(),
    variableDeclarations: new Map()
  };
}

function addPatternBindings(scope, pattern) {
  if (!pattern || !scope) return;
  if (pattern.type === 'TSParameterProperty') {
    addPatternBindings(scope, pattern.parameter);
    return;
  }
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

function collectDestructuredBindings(pattern) {
  const output = [];
  const stack = [{ pattern, sourceProperty: null }];
  while (stack.length) {
    const entry = stack.pop();
    const current = entry.pattern;
    if (!current) continue;
    if (current.type === 'Identifier') {
      output.push({ name: current.name, sourceProperty: entry.sourceProperty });
      continue;
    }
    if (current.type === 'AssignmentPattern') {
      stack.push({ pattern: current.left, sourceProperty: entry.sourceProperty });
      continue;
    }
    if (current.type !== 'ObjectPattern') continue;

    for (const property of current.properties) {
      if (property.type !== 'Property') continue;
      const key = property.computed
        ? literalString(property.key)
        : property.key.type === 'Identifier' ? property.key.name : property.key.value;
      if (typeof key !== 'string') continue;
      stack.push({
        pattern: property.value,
        sourceProperty: entry.sourceProperty || key
      });
    }
  }
  return output;
}

function nearestFunctionScope(scope) {
  let current = scope;
  while (current && current.type !== 'function' && current.type !== 'program') {
    current = current.parent;
  }
  return current || scope;
}

function addFunctionParameterName(scope, pattern) {
  if (!scope || !pattern) return;
  if (pattern.type === 'Identifier') {
    scope.parameterNames.add(pattern.name);
  } else if (pattern.type === 'AssignmentPattern') {
    addFunctionParameterName(scope, pattern.left);
  } else if (pattern.type === 'RestElement') {
    addFunctionParameterName(scope, pattern.argument);
  } else if (pattern.type === 'TSParameterProperty') {
    addFunctionParameterName(scope, pattern.parameter);
  }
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
  const target = unwrapChain(node);
  return target && target.type === 'Literal' && typeof target.value === 'string'
    ? target.value : null;
}

function propertyName(member) {
  const target = unwrapChain(member);
  if (!target || target.type !== 'MemberExpression') return null;
  if (!target.computed && target.property.type === 'Identifier') return target.property.name;
  return literalString(target.property);
}

function requireModuleName(expression, scope) {
  const target = unwrapChain(expression);
  const callee = target && unwrapChain(target.callee);
  if (!target || target.type !== 'CallExpression' || !callee ||
    callee.type !== 'Identifier' || callee.name !== 'require' ||
    resolveBinding(scope, 'require')) return null;
  return literalString(target.arguments[0]);
}

function registerRequireBindings(ast, scopeIndex, bindingScopeIndex, nodeLimit) {
  const stack = [ast];
  const candidateNodes = [];
  const functionDeclarations = [];
  let visited = 0;
  while (stack.length) {
    const node = stack.pop();
    visited += 1;
    if (visited > nodeLimit) return { complete: false, visited, candidateNodes, functionDeclarations };
    if (node.type === 'FunctionDeclaration') functionDeclarations.push(node);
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
  return { complete: true, visited, candidateNodes, functionDeclarations };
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
      for (const parameter of node.params) {
        addPatternBindings(scope, parameter);
        addFunctionParameterName(scope, parameter);
      }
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
    const bindings = collectDestructuredBindings(entry.declaration.id);
    for (const binding of bindings) {
      const declarations = entry.scope.variableDeclarations.get(binding.name) || [];
      declarations.push({
        kind: entry.kind,
        init: entry.declaration.init,
        destructuredSourceProperty: binding.sourceProperty
      });
      entry.scope.variableDeclarations.set(binding.name, declarations);
    }
  }

  const requireBindings = registerRequireBindings(ast, scopeIndex, bindingScopeIndex, nodeLimit);
  return {
    complete: requireBindings.complete,
    visited: visited + requireBindings.visited,
    scopeIndex,
    parentIndex,
    candidateNodes: requireBindings.candidateNodes || [],
    functionDeclarations: requireBindings.functionDeclarations || [],
    bindingScopeIndex
  };
}

const TRANSPARENT_EXPRESSION_TYPES = new Set([
  'ChainExpression', 'ParenthesizedExpression', 'TSAsExpression',
  'TSTypeAssertion', 'TSNonNullExpression', 'TSSatisfiesExpression',
  'TSInstantiationExpression'
]);

function unwrapChain(node) {
  let current = node;
  while (current && TRANSPARENT_EXPRESSION_TYPES.has(current.type)) current = current.expression;
  return current;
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
  node = unwrapChain(node);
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

function isGlobalObjectIdentifier(identifier, scope, visited = new Map(), depth = 0) {
  const target = unwrapChain(identifier);
  if (!target || target.type !== 'Identifier' || depth > 4) return false;
  if (
    ['globalThis', 'global', 'window', 'self'].includes(target.name) &&
    !resolveBinding(scope, target.name)
  ) return true;

  const declaration = getUniqueVariableDeclaration(scope, target.name);
  if (!declaration || declaration.kind !== 'const' || !declaration.init) return false;
  const key = declaration.bindingScope;
  let names = visited.get(key);
  if (!names) {
    names = new Set();
    visited.set(key, names);
  }
  if (names.has(target.name)) return false;
  names.add(target.name);
  return isGlobalObjectIdentifier(
    declaration.init,
    declaration.bindingScope,
    visited,
    depth + 1
  );
}

function isGlobalObjectMember(callee, scope, member) {
  const target = unwrapChain(callee);
  if (!target || target.type !== 'MemberExpression' || propertyName(target) !== member) return false;
  return isGlobalObjectIdentifier(target.object, scope);
}

function isGlobalEvaluatorIdentifier(identifier, scope, evaluatorName, visited = new Map(), depth = 0) {
  const target = unwrapChain(identifier);
  if (!target || target.type !== 'Identifier' || depth > 4) return false;
  if (target.name === evaluatorName && !resolveBinding(scope, evaluatorName)) return true;
  const declaration = getUniqueVariableDeclaration(scope, target.name);
  if (!declaration || declaration.kind !== 'const' || !declaration.init) return false;
  const key = declaration.bindingScope;
  let names = visited.get(key);
  if (!names) {
    names = new Set();
    visited.set(key, names);
  }
  if (names.has(target.name)) return false;
  names.add(target.name);
  const initializer = unwrapChain(declaration.init);
  if (initializer.type === 'Identifier') {
    return isGlobalEvaluatorIdentifier(initializer, declaration.bindingScope, evaluatorName, visited, depth + 1);
  }
  return isGlobalObjectMember(initializer, declaration.bindingScope, evaluatorName);
}

function shellOptionsObject(options, scope) {
  let object = options;
  if (object && object.type === 'Identifier') {
    const declaration = getUniqueVariableDeclaration(scope, object.name);
    if (!declaration || declaration.kind !== 'const') return null;
    object = declaration.init;
    if (!object || object.type !== 'CallExpression') return null;
  }
  if (object && object.type === 'CallExpression') {
    if (
      !isMemberProperty(unwrapChain(object.callee), 'Object', 'freeze') ||
      resolveBinding(scope, 'Object') ||
      object.arguments.length !== 1
    ) return null;
    object = object.arguments[0];
  }
  return object && object.type === 'ObjectExpression' ? object : null;
}

function shellOptionEnabled(args, scope) {
  const optionsIndex = args.length >= 3 ? 2 : 1;
  const options = shellOptionsObject(args[optionsIndex], scope);
  if (!options) return false;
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

function isFunctionParameter(scope, name) {
  const bindingScope = resolveBinding(scope, name);
  return Boolean(bindingScope &&
    bindingScope.type === 'function' &&
    !bindingScope.variableDeclarations.has(name));
}

function hasRequestParameterInScopeChain(scope) {
  let current = scope;
  while (current) {
    if (current.type === 'function' &&
      (current.parameterNames.has('req') || current.parameterNames.has('request'))) return true;
    current = current.parent;
  }
  return false;
}

function isRequestDerivedMember(node, scope) {
  const segments = [];
  let current = unwrapChain(node);
  while (current && current.type === 'MemberExpression') {
    segments.unshift(propertyName(current));
    current = current.object;
  }

  return Boolean(current &&
    current.type === 'Identifier' &&
    ['req', 'request'].includes(current.name) &&
    isFunctionParameter(scope, current.name) &&
    REQUEST_SOURCE_PROPERTIES.has(segments[0]));
}

function containsRequestDerivedValue(expression, scope) {
  if (!expression) return false;
  // Only req/request function parameters are recognized request sources.
  // If neither binding exists in this lexical scope or an outer scope, a deep
  // expression cannot contain a supported request source and needs no traversal.
  if (!hasRequestParameterInScopeChain(scope)) return false;
  const stack = [{ node: expression, depth: 0 }];
  const visited = new WeakSet();
  let nodeCount = 0;

  while (stack.length) {
    const entry = stack.pop();
    const node = unwrapChain(entry.node);
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    nodeCount += 1;
    enforceExpressionLimit(
      nodeCount,
      MAX_REQUEST_SOURCE_EXPRESSION_NODES,
      'request-source-expression-node-limit'
    );
    enforceExpressionLimit(
      entry.depth,
      MAX_REQUEST_SOURCE_EXPRESSION_DEPTH,
      'request-source-expression-depth-limit'
    );

    if (node.type === 'MemberExpression' && isRequestDerivedMember(node, scope)) {
      return true;
    }

    if (node.type === 'Identifier') {
      const declaration = getUniqueVariableDeclaration(scope, node.name);
      if (declaration && declaration.kind === 'const' && declaration.init) {
        const destructuredSourceProperty = declaration.destructuredSourceProperty;
        const initializer = unwrapChain(declaration.init);
        if (destructuredSourceProperty &&
          initializer.type === 'Identifier' &&
          isFunctionParameter(scope, initializer.name) &&
          REQUEST_SOURCE_PROPERTIES.has(destructuredSourceProperty)) {
          return true;
        }
        stack.push({ node: declaration.init, depth: entry.depth + 1 });
      }
      continue;
    }

    if (node.type === 'NewExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === 'URL' &&
      !resolveBinding(scope, 'URL')) {
      const firstArgument = node.arguments[0];
      const absoluteLiteral = literalString(firstArgument);
      if (absoluteLiteral && (absoluteLiteral.startsWith('https://') || absoluteLiteral.startsWith('http://'))) {
        // An absolute URL ignores the optional base argument; do not taint it
        // merely because a request value appears in an unused base expression.
        stack.push({ node: firstArgument, depth: entry.depth + 1 });
        continue;
      }
    }

    for (const child of childNodes(node)) {
      stack.push({ node: child, depth: entry.depth + 1 });
    }
  }
  return false;
}

function isServerSideSourcePath(repoPath) {
  const normalized = normalizeRepoPath(repoPath);
  return normalized.startsWith('packages/') ||
    normalized.startsWith('apps/api/') ||
    normalized.startsWith('apps/plugin-runner/') ||
    normalized.startsWith('scripts/');
}

function isGlobalFetchCallee(callee, scope) {
  const target = unwrapChain(callee);
  if (target.type === 'Identifier') {
    return target.name === 'fetch' && !resolveBinding(scope, 'fetch');
  }
  return isGlobalObjectMember(target, scope, 'fetch');
}

function resolveFilesystemApi(callee, scope) {
  const direct = resolveApi(callee, scope);
  if (direct && FILESYSTEM_MODULES.has(direct.moduleName) && FILESYSTEM_PATH_SINKS.has(direct.name)) {
    return direct;
  }

  const target = unwrapChain(callee);
  if (!target || target.type !== 'MemberExpression' || propertyName(target.object) !== 'promises') return null;
  const promisesBinding = resolveApi(target.object, scope);
  if (!promisesBinding || !['node:fs', 'fs'].includes(promisesBinding.moduleName) || promisesBinding.name !== 'promises') return null;
  const name = propertyName(target);
  return FILESYSTEM_PATH_SINKS.has(name)
    ? { moduleName: promisesBinding.moduleName + '/promises', name }
    : null;
}

function filesystemPathArguments(apiName, args) {
  if ([
    'copyFile', 'copyFileSync', 'rename', 'renameSync',
    'link', 'linkSync', 'symlink', 'symlinkSync'
  ].includes(apiName)) {
    return args.slice(0, 2);
  }
  return args.length ? [args[0]] : [];
}

function isPathSeparatorMember(node, scope) {
  const current = unwrapChain(node);
  if (!current || current.type !== 'MemberExpression' ||
    propertyName(current) !== 'sep' || current.object.type !== 'Identifier') return false;
  const binding = resolveModuleBinding(scope, current.object.name);
  return Boolean(binding && ['node:path', 'path'].includes(binding.moduleName));
}

function getPathGuardRoot(expression, scope, depth = 0) {
  if (!expression || depth > 4) return null;
  const current = unwrapChain(expression);
  if (current.type === 'Identifier') {
    const declaration = getUniqueVariableDeclaration(scope, current.name);
    if (declaration && declaration.kind === 'const' && declaration.init) {
      return getPathGuardRoot(declaration.init, scope, depth + 1);
    }
    return current;
  }
  if (current.type === 'BinaryExpression' && current.operator === '+' &&
    isPathSeparatorMember(current.right, scope)) {
    return current.left;
  }
  return null;
}

function findPathResolveCall(expression, scope) {
  if (!expression) return null;
  const stack = [expression];
  const visited = new WeakSet();
  let count = 0;
  while (stack.length) {
    const current = unwrapChain(stack.pop());
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    count += 1;
    if (count > 128) return null;
    if (current.type === 'CallExpression') {
      const api = resolveApi(current.callee, scope);
      if (api && ['node:path', 'path'].includes(api.moduleName) && api.name === 'resolve') {
        return current;
      }
    }
    if (current.type === 'Identifier') {
      const declaration = getUniqueVariableDeclaration(scope, current.name);
      if (declaration && declaration.kind === 'const' && declaration.init) {
        stack.push(declaration.init);
      }
      continue;
    }
    stack.push(...childNodes(current));
  }
  return null;
}

function samePathComponent(left, right) {
  if (!left || !right || left.type !== right.type) return false;
  if (left.type === 'Identifier') return left.name === right.name;
  if (left.type === 'Literal') return left.value === right.value && left.regex?.pattern === right.regex?.pattern;
  if (left.type === 'MemberExpression') {
    return left.computed === right.computed &&
      propertyName(left) === propertyName(right) &&
      samePathComponent(left.object, right.object);
  }
  return false;
}

function canonicalRootMatches(fileResolve, guardRoot, scope) {
  if (samePathComponent(fileResolve.arguments[0], guardRoot)) return true;
  const guardResolve = findPathResolveCall(guardRoot, scope);
  if (!guardResolve || guardResolve.arguments.length === 0 ||
    guardResolve.arguments.length >= fileResolve.arguments.length) return false;
  return guardResolve.arguments.every((argument, index) =>
    samePathComponent(argument, fileResolve.arguments[index]));
}

function branchAlwaysExits(statement) {
  if (!statement) return false;
  if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') return true;
  return statement.type === 'BlockStatement' &&
    statement.body.length > 0 &&
    statement.body.every(branchAlwaysExits);
}

function getNegatedStartsWithRoot(test, variableName, scope) {
  const stack = [{ node: test, underAnd: false }];
  const visited = new WeakSet();
  let count = 0;
  while (stack.length) {
    const entry = stack.pop();
    const node = unwrapChain(entry.node);
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    count += 1;
    if (count > 128) return null;

    if (node.type === 'UnaryExpression' && node.operator === '!' &&
      node.argument.type === 'CallExpression') {
      const call = node.argument;
      const callee = unwrapChain(call.callee);
      if (callee.type === 'MemberExpression' &&
        propertyName(callee) === 'startsWith' &&
        callee.object.type === 'Identifier' &&
        callee.object.name === variableName &&
        call.arguments.length === 1) {
        const root = getPathGuardRoot(call.arguments[0], scope);
        if (root && !entry.underAnd) return root;
      }
    }

    if (node.type === 'LogicalExpression') {
      const underAnd = entry.underAnd || node.operator === '&&';
      stack.push({ node: node.left, underAnd });
      stack.push({ node: node.right, underAnd });
      continue;
    }

    for (const child of childNodes(node)) stack.push({ node: child, underAnd: entry.underAnd });
  }
  return null;
}

function hasCanonicalRootGuard(node, argument, scope, parentIndex) {
  if (!argument || argument.type !== 'Identifier' || !parentIndex) return false;
  const declaration = getUniqueVariableDeclaration(scope, argument.name);
  if (!declaration || declaration.kind !== 'const') return false;
  const fileResolve = findPathResolveCall(declaration.init, scope);
  if (!fileResolve || fileResolve.arguments.length < 2) return false;

  let statement = node;
  let block = parentIndex.get(statement);
  while (block && block.type !== 'BlockStatement') {
    statement = block;
    block = parentIndex.get(block);
  }
  if (!block || !Array.isArray(block.body)) return false;
  const statementIndex = block.body.indexOf(statement);
  if (statementIndex < 1) return false;

  for (let index = 0; index < statementIndex; index += 1) {
    const prior = block.body[index];
    if (prior.type !== 'IfStatement' || !branchAlwaysExits(prior.consequent)) continue;
    const guardRoot = getNegatedStartsWithRoot(prior.test, argument.name, scope);
    if (guardRoot && canonicalRootMatches(fileResolve, guardRoot, scope)) return true;
  }
  return false;
}

function detectFilesystemFinding(node, scope, context = {}) {
  if (node.type !== 'CallExpression' || !isServerSideSourcePath(context.repoPath)) return null;
  const api = resolveFilesystemApi(node.callee, scope);
  if (!api) return null;
  const pathArguments = filesystemPathArguments(api.name, node.arguments);
  const taintedArguments = pathArguments.filter(argument =>
    containsRequestDerivedValue(argument, scope));
  if (!taintedArguments.length) return null;

  // Recognize only a local const path.resolve(...) followed by a fail-closed
  // startsWith(root + path.sep) guard in the same block. Do not trust helper
  // names, path.basename, or a bare path.resolve call as proof of containment.
  if (taintedArguments.every(argument =>
    hasCanonicalRootGuard(node, argument, scope, context.parentIndex))) return null;

  return {
    ruleId: 'VSSEC-SAST-005',
    line: node.loc.start.line,
    message: 'A request-derived value reaches a filesystem path argument; validate path segments and prove canonical-root containment. Symlink containment requires separate review.'
  };
}

function containsRequestDerivedHttpOptions(expression, scope, depth = 0) {
  if (!expression) return false;
  enforceExpressionLimit(
    depth,
    MAX_HTTP_OPTIONS_ANALYSIS_DEPTH,
    'http-options-analysis-depth-limit'
  );
  const node = unwrapChain(expression);

  if (node.type === 'Identifier') {
    const declaration = getUniqueVariableDeclaration(scope, node.name);
    if (declaration && declaration.kind === 'const' && declaration.init) {
      return containsRequestDerivedHttpOptions(declaration.init, scope, depth + 1);
    }
    return containsRequestDerivedValue(node, scope);
  }

  if (node.type !== 'ObjectExpression') return containsRequestDerivedValue(node, scope);

  for (const property of node.properties) {
    if (property.type === 'SpreadElement') {
      if (property.argument.type === 'ObjectExpression') {
        if (containsRequestDerivedHttpOptions(property.argument, scope, depth + 1)) return true;
      } else if (containsRequestDerivedValue(property.argument, scope)) {
        // An unknown request-derived spread may contribute host/hostname/protocol/port.
        return true;
      }
      continue;
    }
    if (property.type !== 'Property') continue;

    const key = property.computed
      ? literalString(property.key)
      : property.key.type === 'Identifier' ? property.key.name : literalString(property.key);

    if (key === null) {
      if (containsRequestDerivedValue(property.key, scope) ||
        containsRequestDerivedValue(property.value, scope)) return true;
      continue;
    }

    if (OUTBOUND_HTTP_DESTINATION_PROPERTIES.has(key) &&
      containsRequestDerivedValue(property.value, scope)) return true;
  }
  return false;
}

function isHttpOptionsExpression(expression, scope, depth = 0) {
  if (!expression) return false;
  enforceExpressionLimit(
    depth,
    MAX_HTTP_OPTIONS_ANALYSIS_DEPTH,
    'http-options-analysis-depth-limit'
  );
  const node = unwrapChain(expression);
  if (node.type === 'ObjectExpression') return true;

  if (node.type === 'Identifier') {
    const declaration = getUniqueVariableDeclaration(scope, node.name);
    return Boolean(declaration &&
      declaration.kind === 'const' &&
      declaration.init &&
      isHttpOptionsExpression(declaration.init, scope, depth + 1));
  }

  // A request-derived object such as req.body.options may be passed directly.
  // Do not treat arbitrary call expressions or callback functions as options:
  // their internal request references are not proof of destination flow.
  return node.type === 'MemberExpression' && isRequestDerivedMember(node, scope);
}

function detectOutboundFinding(node, scope, context = {}) {
  if (node.type !== 'CallExpression' ||
    !isServerSideSourcePath(context.repoPath) ||
    !node.arguments.length) return null;

  const callee = unwrapChain(node.callee);
  const globalFetch = isGlobalFetchCallee(callee, scope);
  const httpApi = resolveApi(callee, scope);
  const outboundHttp = Boolean(httpApi &&
    OUTBOUND_HTTP_MODULES.has(httpApi.moduleName) &&
    OUTBOUND_HTTP_APIS.has(httpApi.name));

  if (!(globalFetch || outboundHttp)) return null;
  const firstArgument = node.arguments[0];
  // fetch() accepts RequestInfo, not Node's { hostname, path } options object.
  if (globalFetch && firstArgument.type === 'ObjectExpression') return null;

  let requestDerivedDestination = false;
  if (globalFetch) {
    requestDerivedDestination = containsRequestDerivedValue(firstArgument, scope);
  } else if (isHttpOptionsExpression(firstArgument, scope)) {
    // http.request(options[, callback]) and http.get(options[, callback]).
    requestDerivedDestination = containsRequestDerivedHttpOptions(firstArgument, scope);
  } else {
    // Node also supports request(url[, options][, callback]); the second
    // argument overrides destination properties parsed from the first URL.
    requestDerivedDestination = containsRequestDerivedValue(firstArgument, scope);
    const optionsArgument = node.arguments[1];
    if (!requestDerivedDestination &&
      isHttpOptionsExpression(optionsArgument, scope) &&
      containsRequestDerivedHttpOptions(optionsArgument, scope)) {
      requestDerivedDestination = true;
    }
  }

  if (!requestDerivedDestination) return null;

  return {
    ruleId: 'VSSEC-SAST-004',
    line: node.loc.start.line,
    message: 'A request-derived value reaches an outbound HTTP destination; validate the destination against an explicit scheme and host allowlist.'
  };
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

function isIdentifierNamed(node, name) {
  const target = unwrapChain(node);
  return Boolean(target && target.type === 'Identifier' && target.name === name);
}

function memberPathMatches(node, rootName, properties) {
  let current = unwrapChain(node);
  for (let index = properties.length - 1; index >= 0; index -= 1) {
    if (!current || current.type !== 'MemberExpression' || propertyName(current) !== properties[index]) return false;
    current = unwrapChain(current.object);
  }
  return isIdentifierNamed(current, rootName);
}

function objectPropertyName(property) {
  if (!property || property.type !== 'Property' || property.kind !== 'init') return null;
  if (!property.computed && property.key.type === 'Identifier') return property.key.name;
  return literalString(property.key);
}

function findUniqueObjectProperty(objectExpression, name) {
  if (!objectExpression || objectExpression.type !== 'ObjectExpression' ||
    objectExpression.properties.some(property => property.type === 'SpreadElement')) return null;
  const matches = objectExpression.properties.filter(property => objectPropertyName(property) === name);
  return matches.length === 1 ? matches[0] : null;
}

function hasReviewedLibraryCapabilityHelper(functionDeclarations) {
  const matches = functionDeclarations.filter(node =>
    node.type === 'FunctionDeclaration' && node.id && node.id.name === 'assertLibraryCapability');
  if (matches.length !== 1) return false;
  const fn = matches[0];
  if (fn.params.length !== 3 || !['ctx', 'queryable', 'siteId'].every((name, index) => isIdentifierNamed(fn.params[index], name))) return false;
  if (!fn.body || fn.body.body.length !== 1) return false;
  const statement = fn.body.body[0];
  if (statement.type !== 'ExpressionStatement' || !statement.expression || statement.expression.type !== 'AwaitExpression') return false;
  const call = unwrapChain(statement.expression.argument);
  if (!call || call.type !== 'CallExpression' || call.arguments.length !== 5) return false;
  const callee = unwrapChain(call.callee);
  return Boolean(callee && callee.type === 'MemberExpression' &&
    isIdentifierNamed(callee.object, 'ctx') && propertyName(callee) === 'assertSiteCapabilityInTransaction' &&
    isIdentifierNamed(call.arguments[0], 'queryable') &&
    isIdentifierNamed(call.arguments[1], 'ctx') &&
    isIdentifierNamed(call.arguments[2], 'siteId') &&
    memberPathMatches(call.arguments[3], 'ctx', ['actor', 'user', 'id']) &&
    literalString(call.arguments[4]) === 'library:manage');
}

function hasReviewedLibraryMutationAuthorizationFactory(functionDeclarations) {
  const matches = functionDeclarations.filter(node =>
    node.type === 'FunctionDeclaration' && node.id && node.id.name === 'libraryMutationAuthorization');
  if (matches.length !== 1) return false;
  const fn = matches[0];
  if (fn.params.length !== 2 || !isIdentifierNamed(fn.params[0], 'ctx') || !isIdentifierNamed(fn.params[1], 'siteId')) return false;
  if (!fn.body || fn.body.body.length !== 1 || fn.body.body[0].type !== 'ReturnStatement') return false;
  const arrow = unwrapChain(fn.body.body[0].argument);
  if (!arrow || arrow.type !== 'ArrowFunctionExpression' || arrow.params.length !== 1 || !isIdentifierNamed(arrow.params[0], 'queryable')) return false;
  const call = unwrapChain(arrow.body);
  return Boolean(call && call.type === 'CallExpression' && call.arguments.length === 3 &&
    isIdentifierNamed(call.callee, 'assertLibraryCapability') &&
    isIdentifierNamed(call.arguments[0], 'ctx') &&
    isIdentifierNamed(call.arguments[1], 'queryable') &&
    isIdentifierNamed(call.arguments[2], 'siteId'));
}

function detectLibraryMutationAuthorizationFinding(node, scope, context = {}) {
  if (node.type !== 'CallExpression' || normalizeRepoPath(context.repoPath) !== 'apps/api/src/library-routes.js') return null;
  const libraryStoreBinding = getUniqueVariableDeclaration(scope, 'libraryStore');
  if (!libraryStoreBinding || libraryStoreBinding.kind !== 'const' ||
    libraryStoreBinding.destructuredSourceProperty !== 'libraryStore' ||
    !isIdentifierNamed(libraryStoreBinding.init, 'ctx')) return null;
  const callee = unwrapChain(node.callee);
  if (!callee || callee.type !== 'MemberExpression' ||
    !isIdentifierNamed(callee.object, 'libraryStore') ||
    !LIBRARY_MUTATION_METHODS.has(propertyName(callee))) return null;

  const options = unwrapChain(node.arguments[0]);
  const authorize = findUniqueObjectProperty(options, 'authorize');
  const authorizationCall = authorize && unwrapChain(authorize.value);
  const validCallback = Boolean(authorizationCall && authorizationCall.type === 'CallExpression' &&
    authorizationCall.arguments.length === 2 &&
    isIdentifierNamed(authorizationCall.callee, 'libraryMutationAuthorization') &&
    isIdentifierNamed(authorizationCall.arguments[0], 'ctx') &&
    isIdentifierNamed(authorizationCall.arguments[1], 'siteId'));
  const validHelpers = hasReviewedLibraryCapabilityHelper(context.functionDeclarations || []) &&
    hasReviewedLibraryMutationAuthorizationFactory(context.functionDeclarations || []);
  if (validCallback && validHelpers) return null;

  return {
    ruleId: 'VSSEC-SAST-006',
    line: node.loc.start.line,
    message: 'A library store mutation is missing the reviewed transaction-bound library:manage authorization callback.'
  };
}

function detectNodeFinding(node, scope, context = {}) {
  const libraryMutationFinding = detectLibraryMutationAuthorizationFinding(node, scope, context);
  if (libraryMutationFinding) return libraryMutationFinding;
  const filesystemFinding = detectFilesystemFinding(node, scope, context);
  if (filesystemFinding) return filesystemFinding;
  const outboundFinding = detectOutboundFinding(node, scope, context);
  if (outboundFinding) return outboundFinding;
  const domFinding = detectDomFinding(node, scope, context);
  if (domFinding) return domFinding;
  if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return null;
  const callee = unwrapChain(node.callee);

  if (node.type === 'CallExpression' &&
    isGlobalEvaluatorIdentifier(callee, scope, 'eval') &&
    hasDynamicArgument(node)) {
    return {
      ruleId: 'VSSEC-SAST-001',
      line: node.loc.start.line,
      message: 'Potential dynamic JavaScript evaluation with a non-literal input.'
    };
  }

  if ((node.type === 'CallExpression' || node.type === 'NewExpression') &&
    isGlobalEvaluatorIdentifier(callee, scope, 'Function') &&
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
      shellOptionEnabled(node.arguments, scope) &&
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
  const babelPlugins = extension === '.tsx'
    ? ['estree', 'typescript', 'jsx']
    : extension === '.ts'
      ? ['estree', 'typescript']
      : extension === '.jsx' ? ['estree', 'jsx'] : null;

  if (babelPlugins) {
    try {
      const file = babelParser.parse(source, {
        sourceType: 'unambiguous',
        plugins: babelPlugins,
        allowReturnOutsideFunction: extension === '.jsx'
      });
      return {
        ok: true,
        sourceType: file.program.sourceType,
        ast: file.program,
        parserName: 'babel',
        parserVersion: BABEL_PARSER_VERSION
      };
    } catch (error) {
      return {
        ok: false,
        unsupported: false,
        errorCode: 'JAVASCRIPT_PARSE_ERROR',
        error
      };
    }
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
        parserName: 'acorn',
        parserVersion: acorn.version,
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
  return /\.(?:[cm]?js|jsx|tsx?)$/i.test(repoPath);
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
      sourceType: null,
      analysisLimitHits: 0,
      analysisLimitKinds: {}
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
      sourceType: parsed.sourceType,
      analysisLimitHits: 0,
      analysisLimitKinds: {}
    };
  }

  const findings = [];
  const analysisLimitCounts = new Map();
  for (const node of scope.candidateNodes) {
    let finding;
    try {
      finding = detectNodeFinding(node, scope.scopeIndex.get(node), {
        repoPath,
        scopeIndex: scope.scopeIndex,
        parentIndex: scope.parentIndex,
        candidateNodes: scope.candidateNodes,
        functionDeclarations: scope.functionDeclarations
      });
    } catch (error) {
      if (!(error instanceof ExpressionAnalysisLimitError)) throw error;
      analysisLimitCounts.set(
        error.limitName,
        (analysisLimitCounts.get(error.limitName) || 0) + 1
      );
      continue;
    }
    if (finding) findings.push(finding);
  }
  findings.sort((left, right) => left.line - right.line || left.ruleId.localeCompare(right.ruleId));

  const analysisLimitKinds = Object.fromEntries(
    [...analysisLimitCounts.entries()].sort(([left], [right]) => left.localeCompare(right))
  );
  const analysisLimitHits = Object.values(analysisLimitKinds)
    .reduce((total, count) => total + count, 0);

  return {
    complete: analysisLimitHits === 0,
    unsupported: false,
    errorCode: analysisLimitHits ? 'SAST_EXPRESSION_ANALYSIS_LIMIT_REACHED' : null,
    findings,
    nodesVisited: scope.visited,
    sourceType: parsed.sourceType,
    parserName: parsed.parserName,
    parserVersion: parsed.parserVersion,
    analysisLimitHits,
    analysisLimitKinds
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
    name: 'acorn + @babel/parser (ESTree)',
    acornVersion: acorn.version,
    babelParserVersion: BABEL_PARSER_VERSION,
    filesParsed: 0,
    acornFilesParsed: 0,
    babelFilesParsed: 0,
    filesByExtension: { js: 0, cjs: 0, mjs: 0, jsx: 0, ts: 0, tsx: 0 },
    parseErrors: 0,
    unsupportedFiles: 0,
    nodeLimitFiles: 0,
    sourceLimitFiles: 0,
    nodesVisited: 0,
    maximumNodesPerFile: maxNodesPerFile,
    maximumSourceFiles: maxSourceFiles
  };

  const analysis = {
    complete: true,
    expressionLimitFiles: 0,
    expressionLimitHits: 0,
    expressionLimitKinds: {},
    expressionLimitPaths: [],
    expressionLimitPathsTruncated: false,
    maximumRequestSourceExpressionNodes: MAX_REQUEST_SOURCE_EXPRESSION_NODES,
    maximumRequestSourceExpressionDepth: MAX_REQUEST_SOURCE_EXPRESSION_DEPTH,
    maximumHttpOptionsAnalysisDepth: MAX_HTTP_OPTIONS_ANALYSIS_DEPTH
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
      if (result.analysisLimitHits > 0) {
        analysis.expressionLimitFiles += 1;
        if (analysis.expressionLimitPaths.length < MAX_RECORDED_EXPRESSION_LIMIT_PATHS) {
          analysis.expressionLimitPaths.push(repoPath);
        } else {
          analysis.expressionLimitPathsTruncated = true;
        }
        analysis.expressionLimitHits += result.analysisLimitHits;
        for (const [limitName, hits] of Object.entries(result.analysisLimitKinds)) {
          analysis.expressionLimitKinds[limitName] =
            (analysis.expressionLimitKinds[limitName] || 0) + hits;
        }
      }
      const extension = path.extname(repoPath).toLowerCase().slice(1);
      if (Object.hasOwn(parser.filesByExtension, extension)) parser.filesByExtension[extension] += 1;
      if (extension === 'ts' || extension === 'tsx' || extension === 'jsx') parser.babelFilesParsed += 1;
      else parser.acornFilesParsed += 1;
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
  const analysisComplete = analysis.expressionLimitFiles === 0;
  analysis.complete = analysisComplete;
  const complete = workingTree.complete && parserComplete && analysisComplete && !findingsTruncated;
  if (!parserComplete || !analysisComplete) {
    workingTree.complete = false;
    workingTree.errorCode = !parserComplete
      ? 'SAST_PARSER_COVERAGE_INCOMPLETE'
      : 'SAST_EXPRESSION_ANALYSIS_INCOMPLETE';
  }
  analysis.expressionLimitPaths.sort((left, right) => left.localeCompare(right));
  analysis.expressionLimitKinds = Object.fromEntries(
    Object.entries(analysis.expressionLimitKinds).sort(([left], [right]) => left.localeCompare(right))
  );
  const finalized = finalizeFindings(findings);

  return {
    schemaVersion: SCHEMA_VERSION,
    scanner: {
      name: SCANNER_NAME,
      version: SCANNER_VERSION,
      rulesVersion: RULES_VERSION,
      parser: {
        name: 'Acorn + @babel/parser using ESTree nodes',
        acornVersion: acorn.version,
        babelParserVersion: BABEL_PARSER_VERSION
      }
    },
    rules: RULES,
    sourceRevision,
    status: !complete ? 'PARTIAL' : finalized.length ? 'FINDINGS' : 'CLEAN',
    coverage: {
      complete,
      workingTree,
      parser,
      analysis,
      findingsTruncated,
      maximumFindings: MAX_FINDINGS
    },
    findings: finalized
  };
}

function toSarif(report, configuration = {}) {
  const rules = Array.isArray(configuration.rules) ? configuration.rules : RULES;
  const sarif = toSharedSarif(report, { ...configuration, rules });
  const metadataById = new Map(rules.map(rule => [rule.id, rule]));
  const driverRules = sarif.runs[0].tool.driver.rules;

  for (const descriptor of driverRules) {
    const rule = metadataById.get(descriptor.id);
    if (!rule) continue;
    if (rule.references.length) descriptor.helpUri = rule.references[0];
    descriptor.properties = {
      owner: rule.owner,
      threat: rule.threat,
      sources: rule.sources,
      sinks: rule.sinks,
      safeWrappers: rule.safeWrappers,
      severityRationale: rule.severityRationale,
      confidence: rule.confidence,
      references: rule.references,
      limitations: rule.limitations,
      firstSupportedVersion: rule.firstSupportedVersion
    };
  }
  return sarif;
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
    'VirgoScorpio Hub internal JavaScript/TypeScript SAST scanner',
    '',
    'Usage:',
    '  node scripts/security/sast-scan.js [--format json|sarif]',
    '      [--root PATH] [--max-file-bytes N] [--max-nodes-per-file N]',
    '',
    'The scanner is read-only. Acorn parses JavaScript; @babel/parser parses JSX, TypeScript and TSX through ESTree nodes.',
    'Unsupported syntax, parse failures and resource limits produce PARTIAL coverage; type checking and general taint analysis are not provided.',
    'Rules cover dynamic evaluation, shell execution, DOM HTML insertion, request-derived HTTP destinations, and request-derived filesystem paths.',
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
