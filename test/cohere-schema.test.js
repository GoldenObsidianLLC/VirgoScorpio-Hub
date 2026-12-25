'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { assertCohereStructuredOutputSchema } = require('../packages/ai/src/providers/cohere-schema');
const {
  PAGE_DOCUMENT_OUTPUT_SCHEMA,
  TEXT_RESULT_SCHEMA,
  SEO_RESULT_SCHEMA,
  TRANSLATION_RESULT_SCHEMA
} = require('../packages/ai/src/schemas');

test('Cohere preflight accepts the Hub-owned task output schemas', () => {
  for (const schema of [
    PAGE_DOCUMENT_OUTPUT_SCHEMA,
    TEXT_RESULT_SCHEMA,
    SEO_RESULT_SCHEMA,
    TRANSLATION_RESULT_SCHEMA
  ]) {
    assert.equal(assertCohereStructuredOutputSchema(schema), schema);
  }
});

test('Cohere preflight requires a top-level object schema', () => {
  for (const schema of [
    null,
    [],
    { type: 'array', items: { type: 'string' } },
    { properties: {}, required: ['name'] }
  ]) {
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    });
  }
});

test('Cohere preflight rejects malformed nested schema nodes with a typed validation error', () => {
  const schemas = [
    { type: 'object', properties: { value: null }, required: ['value'] },
    { type: 'object', properties: { value: 42 }, required: ['value'] },
    { type: 'object', properties: { value: { anyOf: [null] } }, required: ['value'] },
    { type: 'object', properties: { value: { items: null } }, required: ['value'] }
  ];
  for (const schema of schemas) {
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    });
  }
});

test('Cohere preflight requires at least one required field in every object schema', () => {
  const schemas = [
    { type: 'object', properties: { name: { type: 'string' } } },
    {
      type: 'object',
      properties: {
        nested: { type: 'object', properties: { value: { type: 'string' } }, required: [] }
      },
      required: ['nested']
    },
    {
      type: 'object',
      properties: {
        list: { type: 'array', items: { type: 'object', properties: { value: { type: 'string' } } } }
      },
      required: ['list']
    },
    {
      type: 'object',
      $defs: { node: { type: 'object', properties: { value: { type: 'string' } } } },
      required: ['value']
    },
    {
      type: 'object',
      properties: {
        choice: { anyOf: [{ type: 'object', properties: { value: { type: 'string' } } }, { type: 'null' }] }
      },
      required: ['choice']
    }
  ];

  for (const schema of schemas) {
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    });
  }
});

test('Cohere preflight rejects every explicitly unsupported schema keyword at nested levels', () => {
  const cases = [
    ['allOf', [{ type: 'string' }]],
    ['oneOf', [{ type: 'string' }]],
    ['not', { type: 'string' }],
    ['maximum', 10],
    ['minimum', 0],
    ['minItems', 1],
    ['maxItems', 10],
    ['minLength', 1],
    ['maxLength', 20],
    ['uniqueItems', true],
    ['dependencies', { value: ['other'] }],
    ['dependentRequired', { value: ['other'] }],
    ['propertyNames', { pattern: '^[a-z]+$' }]
  ];

  for (const [keyword, value] of cases) {
    const schema = {
      type: 'object',
      properties: { value: { type: 'string', [keyword]: value } },
      required: ['value']
    };
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    }, 'keyword ' + keyword);
  }
});

test('Cohere preflight rejects unsupported formats and regular-expression tokens', () => {
  for (const format of ['email', 'uri', 'date-time-offset', '']) {
    const schema = {
      type: 'object',
      properties: { value: { type: 'string', format } },
      required: ['value']
    };
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    }, 'format ' + format);
  }

  for (const pattern of ['^name', 'name$', '(?=name)', '(?!name)']) {
    const schema = {
      type: 'object',
      properties: { value: { type: 'string', pattern } },
      required: ['value']
    };
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    }, 'pattern ' + pattern);
  }
});

test('Cohere preflight accepts only Cohere-supported primitive const values', () => {
  for (const value of ['text', 0, 1.5, true, false, null]) {
    const schema = {
      type: 'object',
      properties: { value: { const: value } },
      required: ['value']
    };
    assert.equal(assertCohereStructuredOutputSchema(schema), schema);
  }

  for (const value of [{ nested: 'value' }, ['value'], undefined, NaN, Infinity, -Infinity, 1n, Symbol('value')]) {
    const schema = {
      type: 'object',
      properties: { value: { const: value } },
      required: ['value']
    };
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    });
  }
});

test('Cohere preflight accepts anyOf and local references without dereferencing them', () => {
  const schema = {
    type: 'object',
    properties: {
      value: {
        anyOf: [
          { type: 'string', format: 'date' },
          { type: 'object', properties: { label: { type: 'string', pattern: '[A-Z]{2}[0-9]{3}' } }, required: ['label'] },
          { $ref: '#/$defs/node' },
          { type: 'null' }
        ]
      }
    },
    $defs: {
      node: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } }, required: ['id'] }
    },
    required: ['value']
  };

  assert.equal(assertCohereStructuredOutputSchema(schema), schema);
});

test('Cohere preflight rejects remote references before provider dispatch', () => {
  const schema = {
    type: 'object',
    properties: { value: { $ref: 'https://schemas.example.test/value.json' } },
    required: ['value']
  };
  assert.throws(() => assertCohereStructuredOutputSchema(schema), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
  });
});

test('Cohere preflight rejects additionalProperties schemas that rely on unenforced object constraints', () => {
  const invalid = [
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value']
      }
    },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: { anyOf: [{ type: 'string' }, { type: 'null' }] }
    },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: { $ref: '#/$defs/value' },
      $defs: { value: { type: 'string' } }
    },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: {
        type: 'array',
        items: {
          type: 'object',
          properties: { value: { type: 'string' } },
          required: ['value']
        }
      }
    }
  ];

  for (const schema of invalid) {
    assert.throws(() => assertCohereStructuredOutputSchema(schema), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
    });
  }
});

test('Cohere preflight accepts boolean and straightforward scalar/array additionalProperties schemas', () => {
  const schemas = [
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false
    },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: { type: 'string' }
    },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: { type: 'array', items: { type: 'string' } }
    }
  ];

  for (const schema of schemas) {
    assert.equal(assertCohereStructuredOutputSchema(schema), schema);
  }
});

test('Cohere preflight rejects cyclic schema object graphs safely', () => {
  const schema = { type: 'object', properties: {}, required: ['self'] };
  schema.properties.self = schema;
  assert.throws(() => assertCohereStructuredOutputSchema(schema), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
  });
});
