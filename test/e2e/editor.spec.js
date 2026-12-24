'use strict';

const { test, expect } = require('@playwright/test');
const siteId = '11111111-1111-4111-8111-111111111111';
const contentId = '22222222-2222-4222-8222-222222222222';
const savedPages = [];

async function installMocks(page) {
  await page.route('**/api/v1/auth/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    user: { id: '33333333-3333-4333-8333-333333333333', email: 'admin@example.test', displayName: 'E2E Owner' },
    sites: [{ siteId, siteSlug: 'e2e', siteName: 'E2E Site', roles: ['site-owner'], capabilities: ['*'] }]
  }) }));
  await page.route('**/api/v1/pages/drafts', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: 405, body: 'Method not allowed' });
    const body = route.request().postDataJSON();
    const item = { id: contentId, siteId, title: body.document.title, slug: body.slug, status: 'draft', version: 1, updated_at: new Date().toISOString() };
    savedPages.splice(0, savedPages.length, item);
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ content: { ...item, body: body.document } }) });
  });
  await page.route('**/api/v1/pages**', async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'GET' && url.pathname === '/api/v1/pages') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: savedPages }) });
    return route.fallback();
  });
  await page.route('**/api/v1/pages/validate', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ valid: true, errors: [] }) }));
  await page.route('**/api/v1/preview', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><body><h1>Preview fixture</h1></body></html>' }));
}

test.beforeEach(async ({ page }) => { savedPages.length = 0; await installMocks(page); await page.goto('/admin'); await expect(page.locator('#app-shell')).toBeVisible(); });

test('editor adds widgets, changes viewport, supports undo, and renders preview', async ({ page }) => {
  await page.locator('[data-component="widget.heading"]').click();
  await expect(page.locator('#canvas-root h2')).toBeVisible();
  await expect(page.locator('#node-count')).toContainText('2 components');
  await page.locator('[data-viewport="mobile"]').click();
  await expect(page.locator('#canvas-frame')).toHaveClass(/mobile/);
  await page.locator('#undo').click();
  await expect(page.locator('#node-count')).toContainText('1 component');
  await page.locator('#preview-button').click();
  await expect(page.locator('#preview-dialog')).toBeVisible();
  await expect.poll(() => page.locator('#preview-frame').evaluate(el => el.srcdoc)).toContain('Preview fixture');
});

test('editor saves a draft and displays the returned revision', async ({ page }) => {
  await page.locator('#document-title').fill('A Playwright Page');
  await page.locator('#page-slug').fill('playwright-page');
  await page.locator('#save-button').click();
  await expect(page.locator('#version-label')).toContainText('v1');
  await expect(page.locator('#page-list')).toContainText('A Playwright Page');
  await expect(page.locator('#dirty-status')).toContainText('All changes saved');
  await expect(page.locator('#collaboration-button')).toBeEnabled();
  await expect(page.locator('#collaboration-status')).toContainText('Ready for live draft editing');
});


test('AI Assist accepts only a validated terminal result and requires explicit application', async ({ page }) => {
  await page.locator('[data-component="widget.text"]').click();
  await page.locator('#ai-assist-button').click();
  await expect(page.locator('#ai-assist-dialog')).toBeVisible();
  await page.locator('#ai-assist-source').fill('A rough sentence for editing.');

  const requestId = 'e2e-ai-stream-success';
  const events = [
    { version: 1, requestId, sequence: 0, type: 'stream.started', data: { taskType: 'content_assist', outputMode: 'validated-result' } },
    { version: 1, requestId, sequence: 1, type: 'stream.completed', data: { result: { text: 'A polished sentence for the page.', saved: false, humanReviewRequired: true }, validation: { valid: true } } }
  ];
  await page.route('**/api/v1/ai/content-assist/stream', async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.postDataJSON()).toMatchObject({
      siteId,
      text: 'A rough sentence for editing.',
      operation: 'make-clearer'
    });
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
      body: events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    });
  });

  const before = await page.locator('#canvas-root').innerText();
  await page.locator('#ai-assist-generate').click();
  await expect(page.locator('#ai-assist-result')).toHaveValue('A polished sentence for the page.');
  await expect(page.locator('#ai-assist-apply')).toBeEnabled();
  await expect(page.locator('#canvas-root')).not.toContainText('A polished sentence for the page.');
  expect(await page.locator('#canvas-root').innerText()).toBe(before);

  await page.locator('#ai-assist-apply').click();
  await expect(page.locator('#ai-assist-dialog')).not.toBeVisible();
  await expect(page.locator('#canvas-root')).toContainText('A polished sentence for the page.');
  await expect(page.locator('#dirty-status')).toContainText('Unsaved changes');
});

test('AI Assist discards a failed stream and never enables apply for partial output', async ({ page }) => {
  await page.locator('[data-component="widget.text"]').click();
  await page.locator('#ai-assist-button').click();
  await page.locator('#ai-assist-source').fill('Do not apply partial output.');

  const requestId = 'e2e-ai-stream-failure';
  const events = [
    { version: 1, requestId, sequence: 0, type: 'stream.started', data: { taskType: 'content_assist', outputMode: 'validated-result' } },
    { version: 1, requestId, sequence: 1, type: 'stream.failed', data: { error: { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER', category: 'provider' }, partialOutputDisposition: 'discard' } }
  ];
  await page.route('**/api/v1/ai/content-assist/stream', route => route.fulfill({
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    body: events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
  }));

  await page.locator('#ai-assist-generate').click();
  await expect(page.locator('#ai-assist-result')).toHaveValue('');
  await expect(page.locator('#ai-assist-apply')).toBeDisabled();
  await expect(page.locator('#ai-assist-status')).toContainText('AI assistance could not be completed');
});
