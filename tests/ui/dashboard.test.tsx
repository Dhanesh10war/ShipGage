import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../../src/App';

describe('QAForge Replay Dashboard UI (Days 5 & 6)', () => {
  it('renders header, summary metrics, runs queue, and split-screen defect inspector', () => {
    render(<App />);

    expect(screen.getByText('QAForge')).toBeInTheDocument();
    expect(screen.getByText('Total Runs')).toBeInTheDocument();
    expect(screen.getByText('Total Defects Caught')).toBeInTheDocument();
    expect(screen.getByText('Flaky False Alarms Blocked')).toBeInTheDocument();
    expect(screen.getByText('Hours of Manual QA Saved')).toBeInTheDocument();
    expect(screen.getByText('Test Runs Overview')).toBeInTheDocument();
    expect(screen.getByText(/Split-Screen Defect Inspector/)).toBeInTheDocument();
  });

  it('opens 1-Click Code Exporter and GitHub Issue Generator modals', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Export \.spec\.ts/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Download \.spec\.ts/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close code exporter/i }));

    fireEvent.click(screen.getByRole('button', { name: /Create GitHub Issue/i }));
    expect(screen.getByText('1-Click GitHub Issue Draft')).toBeInTheDocument();
    expect(screen.getByText(/Copy Markdown/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close GitHub issue modal/i }));
  });

  it('opens Target Project Configuration Modal and validates/saves a new project', () => {
    render(<App />);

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
});
