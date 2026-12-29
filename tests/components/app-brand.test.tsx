import {
  TestI18nProvider,
  createTestI18nRuntime,
} from '@nocobase/i18n/testing';
import { render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { AppBrand } from '../../client/layouts/components/app-brand.js';
import enUS from '../../client/locales/en-US.js';

// Rebranding preserves the native accessible home link and compact mode.

const runtime = await createTestI18nRuntime({
  application: { namespace: '@nocobase/app-template-default', resources: enUS },
});

function Wrapper({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <TestI18nProvider runtime={runtime}>
      <MemoryRouter>{children}</MemoryRouter>
    </TestI18nProvider>
  );
}

describe('AppBrand', () => {
  it('links home with the AI OFFICE wordmark in theme colours', () => {
    render(<AppBrand />, { wrapper: Wrapper });
    const link = screen.getByRole('link', {
      name: enUS['navigation.brandHome'],
    });
    expect(link).toHaveAttribute('href', '/');
    const svg = link.querySelector('svg');
    expect(svg).toHaveAttribute('fill', 'currentColor');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(link).toHaveTextContent('OFFICE');
    expect(svg?.querySelector('path')).not.toBeNull();
    // No images: one drawing serves light and dark.
    expect(link.querySelector('img')).toBeNull();
    expect(link).toHaveAccessibleName('AI OFFICE home');
  });

  it('keeps the accessible home link with only the AI initials when compact', () => {
    render(<AppBrand compact />, { wrapper: Wrapper });
    const link = screen.getByRole('link', {
      name: enUS['navigation.brandHome'],
    });
    expect(link.querySelectorAll('svg path')).toHaveLength(1);
    expect(link.querySelector('text')).toBeNull();
    expect(link).toHaveAttribute('href', '/');
    expect(link).toHaveAccessibleName('AI OFFICE home');
  });
});
