// @vitest-environment happy-dom
import type { PropsWithChildren } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppUpdates } from '@/hooks/useAppUpdates';
import { AppUpdateProvider, UpdateHeaderButton } from './AppUpdateProvider';

vi.mock('@/hooks/useAppUpdates', () => ({ useAppUpdates: vi.fn() }));
vi.mock('react-native', () => ({ Modal: ({ visible, children }: PropsWithChildren<{ visible: boolean }>) => visible ? <div role="dialog">{children}</div> : null }));
vi.mock('@/components/ui/box', () => ({ Box: ({ children }: PropsWithChildren) => <div>{children}</div> }));
vi.mock('@/components/ui/hstack', () => ({ HStack: ({ children }: PropsWithChildren) => <div>{children}</div> }));
vi.mock('@/components/ui/vstack', () => ({ VStack: ({ children }: PropsWithChildren) => <div>{children}</div> }));
vi.mock('@/components/ui/text', () => ({ Text: ({ children }: PropsWithChildren) => <span>{children}</span> }));
vi.mock('@/components/ui/icon', () => ({ DownloadIcon: () => null }));
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, onPress, disabled, accessibilityLabel, variant = 'default' }: PropsWithChildren<{
    onPress: () => void; disabled?: boolean; accessibilityLabel?: string; variant?: string;
  }>) => <button onClick={onPress} disabled={disabled} aria-label={accessibilityLabel} data-variant={variant}>{children}</button>,
  ButtonText: ({ children }: PropsWithChildren) => <span>{children}</span>,
  ButtonIcon: () => <span data-testid="download-icon" />,
  ButtonSpinner: () => <span aria-hidden="true">spinner</span>,
}));

let state: ReturnType<typeof useAppUpdates>;
beforeEach(() => {
  state = {
    release: { version: '1.1.6', url: '', bytes: 100, sha256: '' }, visible: true,
    phase: 'available', progress: 0, error: null,
    update: vi.fn().mockResolvedValue(undefined), show: vi.fn(), dismiss: vi.fn(),
  };
  vi.mocked(useAppUpdates).mockImplementation(() => state);
});
afterEach(cleanup);

function App() {
  return <AppUpdateProvider><UpdateHeaderButton /></AppUpdateProvider>;
}

describe('app update prompt and header action', () => {
  it('offers Evet and Sonra and downloads only after consent', () => {
    render(<App />);
    expect(screen.getByText('Yeni sürüm mevcut')).toBeTruthy();
    expect(state.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Evet' }));
    expect(state.update).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Sonra' }));
    expect(state.dismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps a brown primary Güncelle button with a download icon after deferral', () => {
    state.visible = false;
    render(<App />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const button = screen.getByRole('button', { name: 'Güncellemeyi aç' });
    expect(button.textContent).toBe('Güncelle');
    expect(button.getAttribute('data-variant')).toBe('default');
    expect(screen.getByTestId('download-icon')).toBeTruthy();
    fireEvent.click(button);
    expect(state.show).toHaveBeenCalledTimes(1);
  });

  it('shows progress and prevents dismissing or starting another download', () => {
    state.phase = 'downloading';
    state.progress = 42;
    render(<App />);
    expect(screen.getByText('İndiriliyor… %42')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sonra' }));
    fireEvent.click(screen.getByRole('button', { name: 'İndiriliyor…' }));
    expect(state.update).not.toHaveBeenCalled();
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it('explains installation permission and offers installation retry', () => {
    state.phase = 'permission-required';
    render(<App />);
    expect(screen.getByText(/Android ayarlarında/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yükle' }));
    expect(state.update).toHaveBeenCalledTimes(1);
  });

  it('does not render an update action on unsupported platforms or current versions', () => {
    state.release = null;
    render(<App />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
