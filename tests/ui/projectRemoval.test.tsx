import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DashboardPage } from '../../src/pages/DashboardPage';
import { loadProjects, saveProjects } from '../../src/storage/persistence';
import type { Project } from '../../src/types';

function makeProject(overrides: Partial<Project>): Project {
  return {
    id: overrides.id ?? 'proj-1',
    name: overrides.name ?? 'example.com',
    baseUrl: overrides.baseUrl ?? 'https://example.com',
    allowedDomains: overrides.allowedDomains ?? ['example.com'],
    destructiveActionsBlocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Target URL removal & #project-switcher management', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('allows deleting custom, duplicate, and built-in demo URLs directly from Header and persisting empty lists', () => {
    saveProjects([
      makeProject({
        id: 'proj-dup-copy',
        name: 'dhaneshwar-lab.vercel.app (Copy)',
        baseUrl: 'https://dhaneshwar-lab.vercel.app',
      }),
      makeProject({
        id: 'proj-main',
        name: 'dhaneshwar-lab.vercel.app',
        baseUrl: 'https://dhaneshwar-lab.vercel.app',
      }),
      makeProject({
        id: 'proj-linkedin',
        name: 'www.linkedin.com',
        baseUrl: 'https://www.linkedin.com',
      }),
      makeProject({
        id: 'proj-mock-healthy-app',
        name: 'Clean Healthy App',
        baseUrl: 'https://healthy-demo.qaforge.local',
        mockTargetId: 'healthy-app',
      }),
    ]);

    render(<DashboardPage />);

    const switcher = screen.getByLabelText(/Select Target Project/i) as HTMLSelectElement;
    expect(switcher.options).toHaveLength(4);

    // 1-click remove currently selected URL via inline trash button
    fireEvent.click(
      screen.getByRole('button', {
        name: /Remove selected target dhaneshwar-lab\.vercel\.app \(Copy\)/i,
      })
    );
    expect(switcher.options).toHaveLength(3);
    expect(loadProjects().map((p) => p.id)).not.toContain('proj-dup-copy');

    // Open Manage URLs popover and delete built-in demo URL directly
    fireEvent.click(screen.getByRole('button', { name: /Manage target URLs/i }));
    const dialog = screen.getByRole('dialog', { name: /Manage target URLs/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Clear Demo URLs \(1\)/i }));
    expect(switcher.options).toHaveLength(2);
    expect(loadProjects().map((p) => p.id)).not.toContain('proj-mock-healthy-app');

    // Delete remaining custom targets and confirm persistence stays empty instead of re-seeding demos
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Remove www\.linkedin\.com/i,
      })
    );
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Remove dhaneshwar-lab\.vercel\.app/i,
      })
    );

    expect(loadProjects()).toEqual([]);
    expect(switcher).toBeDisabled();
    expect(switcher.options[0].textContent).toMatch(/No targets configured/i);
  });

  it('deduplicates repeated URLs with one click in Manage Target URLs', () => {
    saveProjects([
      makeProject({
        id: 'proj-1',
        name: 'www.linkedin.com',
        baseUrl: 'https://www.linkedin.com',
      }),
      makeProject({
        id: 'proj-2',
        name: 'www.linkedin.com (Copy)',
        baseUrl: 'https://www.linkedin.com/',
      }),
    ]);

    render(<DashboardPage />);
    fireEvent.click(screen.getByRole('button', { name: /Manage target URLs/i }));
    const dialog = screen.getByRole('dialog', { name: /Manage target URLs/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Remove Duplicates \(1\)/i }));

    expect(loadProjects().map((p) => p.id)).toEqual(['proj-1']);
  });
});
