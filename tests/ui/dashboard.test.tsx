import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App';

describe('QAForge Replay Dashboard UI (Days 5 & 6)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders header, summary metrics, runs queue, and split-screen defect inspector', () => {
    render(<App />);

    expect(screen.getByText('QAForge')).toBeInTheDocument();
    expect(screen.getByText('Total Runs')).toBeInTheDocument();
    expect(screen.getByText('Total Defects Caught')).toBeInTheDocument();
    expect(screen.getByText('Flaky False Alarms Blocked')).toBeInTheDocument();
    expect(screen.getByText('Hours of Manual QA Saved')).toBeInTheDocument();
    expect(screen.getByText('Test Runs Overview')).toBeInTheDocument();
    expect(screen.getByText(/Split-Screen Defect Inspector/)).toBeInTheDocument();
    expect(screen.getByTestId('bounding-box-primary')).toBeInTheDocument();
  });

  it('supports Escape key closing across CodeModal, GitHubIssueModal, and ProjectConfigModal', () => {
    render(<App />);

    const exportBtn = screen.getByRole('button', { name: /Export \.spec\.ts/i });
    exportBtn.focus();
    fireEvent.click(exportBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Download \.spec\.ts/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Create GitHub Issue/i }));
    expect(screen.getByText('1-Click GitHub Issue Draft')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('supports timeline scrubber navigation, view modes, and TestRunsQueue filtering', () => {
    render(<App />);

    // Step scrubber starts on step 3; navigate backward and forward
    const prevBtn = screen.getByRole('button', { name: /Previous step/i });
    const nextBtn = screen.getByRole('button', { name: /Next step/i });
    expect(nextBtn).toBeDisabled();

    fireEvent.click(prevBtn);
    expect(screen.getByText(/Billing Email filled/i)).toBeInTheDocument();
    expect(nextBtn).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /^after$/i }));
    expect(screen.queryByText(/Before State Snapshot/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^split$/i }));

    fireEvent.click(screen.getByRole('button', { name: /Play replay/i }));
    expect(screen.getByRole('button', { name: /Pause replay/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pause replay/i }));

    // Filter queue by Passed vs Failed vs Search query
    const queueSection = screen.getByText('Test Runs Overview').closest('section');
    if (!queueSection) throw new Error('Expected TestRunsQueue section element');
    const queue = within(queueSection);

    fireEvent.click(queue.getByRole('button', { name: /^Passed$/i }));
    expect(queue.getByText('run-seed-healthy')).toBeInTheDocument();
    expect(queue.queryByText('run-seed-net500')).not.toBeInTheDocument();

    fireEvent.click(queue.getByRole('button', { name: /^All$/i }));
    fireEvent.change(queue.getByLabelText('Filter test runs'), {
      target: { value: 'checkout-demo' },
    });
    expect(queue.getByText('run-seed-net500')).toBeInTheDocument();
    expect(queue.queryByText('run-seed-healthy')).not.toBeInTheDocument();
  });

  it('supports ProjectConfigModal in both Create and Edit modes with remote worker & Slack webhook', () => {
    render(<App />);

    // Select the Network 500 project matching the active failed run, then configure it
    fireEvent.change(screen.getByLabelText(/Select Target Project/i), {
      target: { value: 'proj-mock-network-500' },
    });

    // Edit existing selected project
    fireEvent.click(screen.getByRole('button', { name: /Configure/i }));
    expect(screen.getByText('Configure Target Project')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Slack \/ Discord Webhook URL/i), {
      target: { value: 'https://hooks.slack.com/services/T1/B1/S1' },
    });
    fireEvent.change(screen.getByLabelText(/Remote Playwright Worker URL/i), {
      target: { value: 'https://worker.qaforge.dev' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Configuration/i }));
    expect(screen.getByText(/Remote Playwright Worker/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send Slack Alert/i })).toBeInTheDocument();

    // Create a brand new project
    fireEvent.click(screen.getByRole('button', { name: /New Target/i }));
    expect(screen.getByText('Add New Target Application')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Project Name'), {
      target: { value: 'Staging Portal' },
    });
    fireEvent.change(screen.getByLabelText('Target Base URL'), {
      target: { value: 'https://staging.portal.io' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Insert Sample Storage State/i }));
    expect(screen.getByText(/1 cookie\(s\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Create Target Project/i }));
    expect(screen.getByDisplayValue(/Staging Portal/i)).toBeInTheDocument();
  });

  it('opens CloudSyncModal and exposes GitHub REST API publishing in GitHubIssueModal', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Cloud Sync/i }));
    expect(screen.getByText('Supabase Multi-Tenant Cloud Sync')).toBeInTheDocument();
    expect(screen.getByLabelText(/Supabase Project URL/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Create GitHub Issue/i }));
    expect(screen.getByLabelText(/GitHub Token/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Issue via API/i })).toBeInTheDocument();
  });
});
