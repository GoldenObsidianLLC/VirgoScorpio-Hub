'use strict';

const UNSUPPORTED_KEYWORDS = Object.freeze([
  'allOf', 'oneOf', 'not',
  'maximum', 'minimum',
  'minItems', 'maxItems',
  'minLength', 'maxLength',
  'uniqueItems',
  'dependencies', 'dependentRequired', 'propertyNames'
]);
const SUPPORTED_FORMATS = new Set(['date-time', 'uuid', 'date', 'time']);
const DEFINITION_KEYWORDS = Object.freeze(['$defs', '$def', 'definitions']);

function schemaError(message) {
  return Object.assign(new Error(message), { code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isSupportedConstValue(value) {
  return value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function validateSchemaNode(node, ancestors, withinAdditionalProperties = false) {
  if (!isRecord(node)) throw schemaError('Cohere Structured Outputs requires object-shaped JSON Schema nodes.');
  if (withinAdditionalProperties &&
      (hasOwn(node, 'required') || hasOwn(node, 'anyOf') || hasOwn(node, '$ref'))) {
    throw schemaError('Cohere Structured Outputs does not enforce required, anyOf, or references inside additionalProperties schemas.');
  }
  if (node.$ref !== undefined && (typeof node.$ref !== 'string' || !node.$ref.startsWith('#'))) {
    throw schemaError('Cohere Structured Outputs permits only local JSON Schema references.');
  }
  if (ancestors.has(node)) throw schemaError('Cohere Structured Outputs does not accept cyclic schema objects.');

  ancestors.add(node);
  try {
    for (const keyword of UNSUPPORTED_KEYWORDS) {
      if (hasOwn(node, keyword)) {
        throw schemaError('Cohere Structured Outputs does not support the schema keyword "' + keyword + '".');
      }
    }

    const objectSchema = node.type === 'object' ||
      (Array.isArray(node.type) && node.type.includes('object')) ||
      hasOwn(node, 'properties');
    if (withinAdditionalProperties && objectSchema) {
      throw schemaError('Cohere Structured Outputs does not enforce object required fields inside additionalProperties schemas.');
    }
    if (objectSchema &&
        (!Array.isArray(node.required) || node.required.length === 0 ||
         node.required.some(name => typeof name !== 'string' || name.length === 0))) {
      throw schemaError('Every object in a Cohere Structured Outputs schema must declare at least one required field.');
    }

    if (hasOwn(node, 'const') && !isSupportedConstValue(node.const)) {
      throw schemaError('Cohere Structured Outputs supports const only for string, number, boolean, and null values.');
    }

    if (node.format !== undefined && !SUPPORTED_FORMATS.has(node.format)) {
      throw schemaError('Cohere Structured Outputs supports only date-time, uuid, date, and time string formats.');
    }

    if (node.pattern !== undefined) {
      if (typeof node.pattern !== 'string' ||
          node.pattern.includes('^') || node.pattern.includes('$') ||
          node.pattern.includes('?=') || node.pattern.includes('?!')) {
        throw schemaError('Cohere Structured Outputs pattern expressions cannot use ^, $, ?=, or ?!.');
      }
    }

    if (node.properties !== undefined) {
      if (!isRecord(node.properties)) throw schemaError('JSON Schema properties must be an object.');
      for (const child of Object.values(node.properties)) validateSchemaNode(child, ancestors, withinAdditionalProperties);
    }

    if (node.items !== undefined) {
      if (Array.isArray(node.items)) {
        for (const child of node.items) validateSchemaNode(child, ancestors, withinAdditionalProperties);
      } else if (isRecord(node.items)) {
        validateSchemaNode(node.items, ancestors, withinAdditionalProperties);
      } else if (typeof node.items !== 'boolean') {
        throw schemaError('JSON Schema items must be a schema object, schema array, or boolean.');
      }
    }

    if (node.anyOf !== undefined) {
      if (!Array.isArray(node.anyOf) || node.anyOf.length === 0) {
        throw schemaError('JSON Schema anyOf must contain at least one schema.');
      }
      for (const child of node.anyOf) validateSchemaNode(child, ancestors, withinAdditionalProperties);
    }

    for (const keyword of DEFINITION_KEYWORDS) {
      if (node[keyword] !== undefined) {
        if (!isRecord(node[keyword])) throw schemaError('JSON Schema definitions must be an object.');
        for (const child of Object.values(node[keyword])) validateSchemaNode(child, ancestors, withinAdditionalProperties);
      }
    }

    if (isRecord(node.additionalProperties)) {
      validateSchemaNode(node.additionalProperties, ancestors, true);
    } else if (node.additionalProperties !== undefined && typeof node.additionalProperties !== 'boolean') {
      throw schemaError('JSON Schema additionalProperties must be a schema object or boolean.');
    }
  } finally {
    ancestors.delete(node);
  }
}

function assertCohereStructuredOutputSchema(schema) {
  if (!isRecord(schema) || schema.type !== 'object') {
    throw schemaError('Cohere Structured Outputs requires the top-level JSON Schema type to be object.');
  }
  validateSchemaNode(schema, new Set());
  return schema;
}

module.exports = { assertCohereStructuredOutputSchema };
