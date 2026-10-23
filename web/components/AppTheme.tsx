import { createContext, useContext, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ConfigProvider, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';

const DARK_QUERY = '(prefers-color-scheme: dark)';
function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/**
 * 用户手动选定的主题；`null` = 跟随系统（D55 的默认行为）。
 *
 * 三态而非两态：手动切过一次之后，系统主题变化就不该再覆盖用户的选择；
 * 而「跟随系统」本身是要能回去的，故不能简单存一个布尔值。
 */
export type ThemeChoice = null | 'dark' | 'light';

/** 三态循环：跟随系统 → 深色 → 浅色 → 跟随系统 */
function nextChoice(current: ThemeChoice, systemDark: boolean): ThemeChoice {
  if (current === null) return systemDark ? 'light' : 'dark';
  if (current === 'dark') return 'light';
  return null;
}

function choiceLabel(current: ThemeChoice): string {
  if (current === null) return '跟随系统';
  return current === 'dark' ? '深色' : '浅色';
}

interface ThemeControl {
  choice: ThemeChoice;
  toggle: () => void;
  label: string;
}

const ThemeContext = createContext<ThemeControl | null>(null);

/**
 * 主题切换按钮。
 *
 * 由页面把它放进顶栏（原型 `bar__toggle` 的位置）——放在固定角落会在滚动时
 * 盖住结果内容，窄屏尤其明显。
 */
export function ThemeToggle() {
  const ctx = useContext(ThemeContext);
  if (!ctx) return null;
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`主题：${ctx.label}`}
      title={`主题：${ctx.label}（点击切换）`}
      onClick={ctx.toggle}
    >
      主题：{ctx.label}
    </button>
  );
}

/** 控件和自有布局共用同一套颜色，系统主题变化不重建页面。 */
export default function AppTheme({ children }: { children: ReactNode }) {
  const systemDark = useSyncExternalStore(subscribe, () => window.matchMedia(DARK_QUERY).matches, () => false);
  const [choice, setChoice] = useState<ThemeChoice>(null);
  const dark = choice === null ? systemDark : choice === 'dark';

  const colors = {
    page: dark ? '#0e0f11' : '#eff0f2',
    surface: dark ? '#17181b' : '#ffffff',
    text: dark ? '#f2f3f5' : '#16171a',
    secondary: dark ? '#989aa1' : '#67696f',
    line: dark ? '#2a2c31' : '#e2e3e7',
    // 行间细线：比 line 更浅，用于同一块面内的行分隔（D79）
    hairline: dark ? '#212328' : '#eef0f2',
    blue: dark ? '#5aa0f5' : '#0b5fd0',
    green: dark ? '#4fc98a' : '#0f7a46',
    // 琥珀 = 紧张 / 超长等待；红 = 无票 / 来不及（D79 色彩语义）
    amber: dark ? '#e0a24a' : '#9a5b00',
    red: dark ? '#f0736a' : '#be2d22',
    panel: dark ? '#212328' : '#f6f7f9',
  };
  const variables = Object.fromEntries(Object.entries(colors).map(([key, value]) => [`--rail-${key}`, value]));
  return (
    <ConfigProvider locale={zhCN} theme={{
      algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: {
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
        colorPrimary: dark ? '#0a84ff' : '#007aff',
        colorBgLayout: colors.page, colorBgContainer: colors.surface,
        colorText: colors.text, colorTextSecondary: colors.secondary,
        colorBorderSecondary: colors.line,
        borderRadius: 12, borderRadiusLG: 20,
        // 小尺寸也是日期单元格的计算基准，触控按钮单独在组件 token 放大。
        controlHeight: 44, controlHeightSM: 24, controlHeightLG: 44,
      },
      components: {
        Form: { itemMarginBottom: 0, labelColor: colors.secondary },
        Button: { controlHeightSM: 44 },
        Input: { inputFontSize: 16 },
        Select: { fontSize: 16 },
        DatePicker: { inputFontSize: 16 },
        Card: { bodyPaddingSM: 20 },
        Collapse: { headerBg: 'transparent', contentBg: colors.surface },
      },
    }}>
      <div className="app-theme" data-theme={dark ? 'dark' : 'light'} style={{ ...variables, colorScheme: dark ? 'dark' : 'light' } as CSSProperties}>
        <ThemeContext.Provider value={{
          choice,
          label: choiceLabel(choice),
          toggle: () => setChoice((prev) => nextChoice(prev, systemDark)),
        }}>
          {children}
        </ThemeContext.Provider>
      </div>
    </ConfigProvider>
  );
}
