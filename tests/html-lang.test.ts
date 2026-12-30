import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultLocale } from '../src/i18n/labels';

describe('index.html', () => {
  it('declares the default locale as the document language, so browsers do not offer to translate it', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toMatch(new RegExp(`<html[^>]*\\blang="${defaultLocale}"`));
  });
});
