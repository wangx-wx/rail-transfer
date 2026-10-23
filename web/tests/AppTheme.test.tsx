import { afterEach, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import AppTheme, { ThemeToggle } from '../components/AppTheme.tsx';

afterEach(() => vi.restoreAllMocks());

/** 模拟系统主题：返回可手动触发 change 的触发器 */
function mockSystemTheme(initialDark: boolean) {
  const state = { dark: initialDark };
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
    get matches() { return state.dark; },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }) as unknown as MediaQueryList);
  return {
    listeners,
    set(dark: boolean) { state.dark = dark; act(() => { listeners.forEach((l) => l()); }); },
  };
}

const themeOf = (c: HTMLElement): string | null | undefined =>
  c.querySelector('[data-theme]')?.getAttribute('data-theme');

afterEach(() => vi.restoreAllMocks());

test('主题跟随系统切换，保留用户输入并移除监听', () => {
  const sys = mockSystemTheme(false);
  const { container, unmount } = render(<AppTheme><input aria-label="输入内容" /></AppTheme>);
  fireEvent.change(screen.getByLabelText('输入内容'), { target: { value: '北京' } });
  expect(themeOf(container)).toBe('light');
  sys.set(true);
  expect(themeOf(container)).toBe('dark');
  expect((screen.getByLabelText('输入内容') as HTMLInputElement).value).toBe('北京');
  unmount();
  expect(sys.listeners.size).toBe(0);
});

// ── 手动切换（对齐原型顶栏的「深色 / 浅色」按钮）──────────
test('主题切换按钮：跟随系统 → 深色 → 浅色 → 跟随系统 三态循环', () => {
  mockSystemTheme(false); // 系统当前浅色
  const { container } = render(<AppTheme><ThemeToggle /></AppTheme>);
  const btn = (): HTMLElement => screen.getByRole('button');
  expect(btn().textContent).toBe('主题：跟随系统');
  expect(themeOf(container)).toBe('light');

  // 系统浅色，第一次点 → 深色
  fireEvent.click(btn());
  expect(btn().textContent).toBe('主题：深色');
  expect(themeOf(container)).toBe('dark');

  // 再点 → 浅色
  fireEvent.click(btn());
  expect(btn().textContent).toBe('主题：浅色');
  expect(themeOf(container)).toBe('light');

  // 再点 → 回到跟随系统
  fireEvent.click(btn());
  expect(btn().textContent).toBe('主题：跟随系统');
  expect(themeOf(container)).toBe('light');
});

test('主题切换按钮：手动选定后系统变化不再覆盖用户选择', () => {
  const sys = mockSystemTheme(false);
  const { container } = render(<AppTheme><ThemeToggle /></AppTheme>);
  fireEvent.click(screen.getByRole('button')); // → 深色
  expect(themeOf(container)).toBe('dark');

  sys.set(false); // 系统仍是浅色
  expect(themeOf(container)).toBe('dark'); // 用户的选择优先

  // 回到跟随系统后，才重新响应系统
  fireEvent.click(screen.getByRole('button')); // → 浅色
  fireEvent.click(screen.getByRole('button')); // → 跟随系统
  sys.set(true);
  expect(themeOf(container)).toBe('dark');
});
