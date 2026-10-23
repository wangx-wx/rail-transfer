/**
 * TransferList 组件渲染测试（jsdom）
 */

import { test, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TransferList from '../components/TransferList.tsx';
import { annotatePlans, mergePlans } from '../lib/plans.ts';
import { parseTransfer } from '../lib/parse.ts';
import transferFixture from '../../test/fixtures/transfer-10.json';
import type { TransferPlan } from '../../shared/types.ts';

function plan(over: Partial<TransferPlan> = {}): TransferPlan {
  return {
    fromStation: '北京南',
    middleStation: '南京南',
    endStation: '上海虹桥',
    firstTrainCode: 'G1',
    secondTrainCode: 'G2',
    firstTrainNo: '1',
    secondTrainNo: '2',
    startTime: '06:00',
    arriveTime: '12:00',
    waitMinutes: 30,
    totalMinutes: 360,
    sameStation: true,
    sameTrain: false,
    score: 0,
    legs: [
      { trainCode: 'G1', trainNo: '1', startStation: '北京南', endStation: '南京南', fromStation: '北京南', toStation: '南京南', startTime: '06:00', arriveTime: '09:00', duration: '03:00', fromStationNo: '01', toStationNo: '05', seatTypes: 'POMO', seats: { ZE: '有' } },
      { trainCode: 'G2', trainNo: '2', startStation: '南京南', endStation: '上海虹桥', fromStation: '南京南', toStation: '上海虹桥', startTime: '09:30', arriveTime: '12:00', duration: '02:30', fromStationNo: '01', toStationNo: '04', seatTypes: 'POMO', seats: { ZE: '无' } },
    ],
    ...over,
  };
}

const groups = (plans: TransferPlan[]) => mergePlans(annotatePlans(plans));

function expandDetails(): void {
  screen.getAllByText('两程详情').forEach((summary) => fireEvent.click(summary));
}

/** 同城异站方案：南京南 → 南京（故意同名不同站，验证按钮出现且用两程各自站码） */
function crossPlan(): TransferPlan {
  const p = plan({ middleStation: '南京南-南京', sameStation: false });
  p.legs = [
    { ...p.legs[0]!, toStation: '南京南' },
    { ...p.legs[1]!, fromStation: '南京', startTime: '10:30' },
  ];
  return p;
}

/** 价格相关 props 的默认值 */
const priceProps = {
  date: '2026-10-07',
  prices: {} as Record<string, Record<string, number>>,
  loadingPrice: new Set<string>(),
  onQueryPrice: vi.fn(),
};

test('TransferList：空列表显示提示', () => {
  render(<TransferList groups={[]} {...priceProps} />);
  expect(screen.getByText('没有中转方案')).toBeTruthy();
});

test('TransferList：完整响应的 10 条方案与 20 程详情均保留', () => {
  const { plans } = parseTransfer(transferFixture);
  expect(plans).toHaveLength(10);
  const { container } = render(<TransferList groups={groups(plans)} {...priceProps} />);
  // D79：方案是一块面里的行，不再是独立卡片
  expect(container.querySelectorAll('.plan')).toHaveLength(10);
  expandDetails();
  expect(container.querySelectorAll('.transfer-leg')).toHaveLength(20);
  expect([...container.querySelectorAll('.leg-heading strong')].map((node) => node.textContent).sort())
    .toEqual(plans.flatMap((plan) => plan.legs.map((leg) => leg.trainCode)).sort());
});

// ── D79：两程各成一行，换乘独立成行横跨整宽 ────────────────
test('TransferList：两程各占一行，换乘在中间独立成行（D79）', () => {
  const { container } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  const body = container.querySelector('.plan')!;
  // 方案摘要区：两程时刻各一行（D77 起摘要里已有每程余票，此处只数行程段）
  expect(body.querySelectorAll(':scope > .leg')).toHaveLength(2);
  expect(body.querySelectorAll(':scope > .node')).toHaveLength(1);

  // 换乘断点里要有等待时长、站对与同站标签
  const node = body.querySelector('.node')!;
  expect(node.textContent).toContain('换乘 30分');
  expect(node.textContent).toContain('南京南');
  expect(node.textContent).toContain('同站');
});

test('TransferList：换乘等待按风险着色（D79）', () => {
  const { container } = render(<TransferList groups={groups([plan({ waitMinutes: 5 })])} {...priceProps} />);
  // 低于换乘下限 → 红色（is-stop）
  expect(container.querySelector('.node__wait')?.className).toContain('is-stop');
});

// 回归：方案之间靠 `.plan:first-child` 去首行分隔线。若有人在每条方案外
// 多包一层 div，每条都成了「第一个孩子」，行间细线会全部消失。
test('TransferList：多条方案是同一个面的直接子级，行间细线不失效（D79）', () => {
  const other = plan({
    middleStation: '郑州东', totalMinutes: 400,
    firstTrainCode: 'G5', secondTrainCode: 'G6',
  });
  const { container } = render(<TransferList groups={groups([plan(), other])} {...priceProps} />);
  const plans = [...container.querySelectorAll('.plan')];
  expect(plans.length).toBeGreaterThanOrEqual(2);
  for (const p of plans) expect(p.parentElement?.className).toBe('sheet');
});

// 回归：重排时丢过这两项——接续方式与「直达列车」一样，是行程类型的标注
test('TransferList：标出接续方式「换乘一次」/「同车接续」', () => {
  const { container: c1 } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  expect(c1.querySelector('.plan')?.textContent).toContain('换乘一次');

  const { container: c2 } = render(<TransferList groups={groups([plan({ sameTrain: true })])} {...priceProps} />);
  expect(c2.querySelector('.plan')?.textContent).toContain('同车接续');
});

test('TransferList：同城异站换乘断点标出「到达站 → 出发站」（D79）', () => {
  const { container } = render(<TransferList groups={groups([crossPlan()])} {...priceProps} />);
  const node = container.querySelector('.node')!;
  expect(node.textContent).toContain('南京南 → 南京');
  expect(node.textContent).toContain('同城异站');
});

test('TransferList：摘要之外完整保留各席别、始发终到与已查价格', () => {
  const p = plan();
  p.legs[0] = { ...p.legs[0]!, startStation: '哈尔滨西', endStation: '深圳北', seats: { ZE: '无', ZY: '有', SWZ: '2', WZ: '无' } };
  const { container } = render(<TransferList groups={groups([p])} {...priceProps} prices={{ '1|01|05': { O: 300, M: 450, '9': 900 }, '2|01|04': { O: 280 } }} />);
  expandDetails();
  // 席别同时出现在卡片摘要行（短名）与展开详情（全名），故详情层用 getAllByText
  expect(screen.getByText('始发 哈尔滨西 · 终到 深圳北')).toBeTruthy();
  expect(screen.getByText('二等座参考价 ¥580')).toBeTruthy();
  for (const text of ['一等座 有', '商务座 2 张', '无座 无']) {
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  }
  // 每程价格完整保留：第一程 3 个席别、第二程 1 个（对齐小表两列）
  const rows = [...container.querySelectorAll('.price-row')].map((r) => [
    r.querySelector('.price-name')!.textContent,
    r.querySelector('.price-amount')!.textContent,
  ]);
  expect(rows).toEqual([
    ['商务座', '¥900'], ['一等座', '¥450'], ['二等座', '¥300'],
    ['二等座', '¥280'],
  ]);
});

test('TransferList：按枢纽分组并展示起终点与总耗时', () => {
  const { container } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  // 枢纽名同时出现在折叠标题与换乘行，故用 getAllByText
  expect(screen.getAllByText(/南京南/).length).toBeGreaterThan(0);
  expect(container.querySelector('.plan__route')?.textContent).toBe('北京南 → 上海虹桥');
  expect(container.querySelector('.plan__sum')?.textContent).toContain('总 6时');
});

// ── 排序键透传到枢纽内（D17/D63）─────────────────────────
test('TransferList：sortBy 决定枢纽内方案的先后', () => {
  // 同一枢纽两条方案：A 更快但换乘紧张，B 慢一些但等待宽裕。
  // legs 的车次号要与方案的车次链一致，否则渲染的是 legs 里的车次
  const mkPair = (a: string, b: string, over: Partial<TransferPlan>): TransferPlan => {
    const p = plan(over);
    p.legs = [
      { ...p.legs[0]!, trainCode: a, trainNo: a },
      { ...p.legs[1]!, trainCode: b, trainNo: b },
    ];
    return p;
  };
  const risky = mkPair('A1', 'A2', { totalMinutes: 300, waitMinutes: 17, firstTrainCode: 'A1', secondTrainCode: 'A2' });
  const calm = mkPair('B1', 'B2', { totalMinutes: 320, waitMinutes: 40, firstTrainCode: 'B1', secondTrainCode: 'B2' });
  const g = groups([risky, calm]);
  const codes = (c: HTMLElement): string[] =>
    [...c.querySelectorAll('.plan__codes')].map((n) => n.textContent ?? '');

  const byDuration = render(<TransferList groups={g} sortBy="duration" {...priceProps} />);
  expect(codes(byDuration.container)).toEqual(['A1 → A2', 'B1 → B2']);
  byDuration.unmount();

  // 综合推荐：风险惩罚让 B 反超
  const byWeighted = render(<TransferList groups={g} sortBy="weighted" {...priceProps} />);
  expect(codes(byWeighted.container)).toEqual(['B1 → B2', 'A1 → A2']);
});

test('TransferList：起终点加粗，与箭头同一行（原型层次）', () => {
  const { container } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  const bolds = [...container.querySelectorAll('.plan__route b')].map((n) => n.textContent);
  expect(bolds).toEqual(['北京南', '上海虹桥']);
});

test('TransferList：展示两程车次与换乘等待', () => {
  const { container } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  // 车次出现在车次链与两条轨道线上，故用 getAllByText
  expect(screen.getAllByText('G1').length).toBeGreaterThan(0);
  expect(screen.getAllByText('G2').length).toBeGreaterThan(0);
  // D79：等待与站名分属不同元素，故断言行内文本
  const node = container.querySelector('.node')!;
  expect(node.textContent).toContain('换乘 30分');
  expect(node.textContent).toContain('南京南');
  expect(node.textContent).toContain('同站');
});

test('TransferList：同车次在不同枢纽展示对应行程、余票、风险和查价站序', () => {
  const nanjing = plan({ totalMinutes: 400 });
  const hangzhou = plan({
    middleStation: '杭州东', totalMinutes: 380, waitMinutes: 10,
    legs: [
      { ...nanjing.legs[0]!, toStation: '杭州东', toStationNo: '06', arriveTime: '09:50', seats: { ZE: '2' } },
      { ...nanjing.legs[1]!, fromStation: '杭州东', fromStationNo: '02', startTime: '10:00' },
    ],
  });
  const onQueryPrice = vi.fn();
  const { container } = render(<TransferList groups={groups([nanjing, hangzhou])} {...priceProps} onQueryPrice={onQueryPrice} />);
  // D79：换乘断点独立成行，等待与站名分属不同元素，故断言整行文本
  const nodes = [...container.querySelectorAll('.node')].map((n) => n.textContent ?? '');
  expect(nodes.some((t) => /换乘 30分/.test(t) && t.includes('南京南'))).toBe(true);
  expect(nodes.some((t) => /换乘 10分/.test(t) && t.includes('杭州东'))).toBe(true);
  const sums = [...container.querySelectorAll('.plan__sum')].map((n) => n.textContent ?? '');
  expect(sums.some((t) => t.includes('总 6时40分'))).toBe(true);
  expect(sums.some((t) => t.includes('总 6时20分'))).toBe(true);
  expect(screen.getByText('二等座 2 张')).toBeTruthy();
  expect(screen.getAllByText('低于换乘下限')).toHaveLength(1);
  expandDetails();
  const buttons = screen.getAllByRole('button', { name: '查价' });
  buttons.forEach((button) => fireEvent.click(button));
  expect(onQueryPrice.mock.calls).toEqual([
    ['1', '01', '05', '2026-10-07', 'POMO'],
    ['2', '01', '04', '2026-10-07', 'POMO'],
    ['1', '01', '06', '2026-10-07', 'POMO'],
    ['2', '02', '04', '2026-10-07', 'POMO'],
  ]);
});

test('TransferList：同枢纽同车次的其他行程可展开，重复响应不生成额外详情', () => {
  const original = plan();
  const alternative = plan({
    fromStation: '北京', totalMinutes: 400,
    legs: [{ ...original.legs[0]!, fromStation: '北京', fromStationNo: '00' }, original.legs[1]!],
  });
  const { container } = render(<TransferList groups={groups([original, alternative, structuredClone(original)])} {...priceProps} />);
  // 起终点各自包在 <b> 里（原型层次），故按整行文本断言而非单个文本节点
  const routes = (): string[] => [...container.querySelectorAll('.plan__route')].map((n) => n.textContent ?? '');
  expect(routes()).toEqual(['北京南 → 上海虹桥']);
  fireEvent.click(screen.getByText('同车次其他方案（1）'));
  expect(routes()).toEqual(['北京南 → 上海虹桥', '北京 → 上海虹桥']);
});

// ── D79：跨 2 天的中转方案要标 +2，不能一律 +1 ─────────────
test('TransferList：跨 2 天以上正确标 +2（D79）', () => {
  const p = plan({ startTime: '20:00', arriveTime: '22:00', totalMinutes: 50 * 60 });
  render(<TransferList groups={groups([p])} {...priceProps} />);
  expect(screen.getByLabelText('跨2天').textContent).toBe('+2');
});

test('TransferList：同城异站标签', () => {
  render(<TransferList groups={groups([plan({ sameStation: false })])} {...priceProps} />);
  expect(screen.getByText('同城异站')).toBeTruthy();
});

test('TransferList：低于下限 / 超长等待标记', () => {
  render(<TransferList groups={groups([plan({ waitMinutes: 5, sameStation: true })])} {...priceProps} />);
  expect(screen.getByText('低于换乘下限')).toBeTruthy();
});

// ── D77 席别全渲染：每程的每个席别都要出现，不只挑一个 ──────
test('TransferList：每程全部席别都渲染，不因无票而隐藏（D77）', () => {
  const p = plan();
  p.legs[0] = { ...p.legs[0]!, seats: { ZE: '有', ZY: '12', SWZ: '无', WZ: '有' } };
  p.legs[1] = { ...p.legs[1]!, seats: { ZE: '无', ZY: '有' } };
  const { container } = render(<TransferList groups={groups([p])} {...priceProps} />);

  // D79：第 N 程是一个行首标签，席别在该行内——断言整行文本。
  // D77：卡片层用短名（二等 / 一等 / 商务 / 无座），展开详情才用全名。
  const rows = [...container.querySelectorAll('.seatrow')].map((r) => r.textContent?.replace(/\s+/g, ' ').trim());
  expect(rows[0]).toContain('第1程');
  for (const s of ['二等 有', '一等 12 张', '商务 无', '无座 有']) {
    expect(rows[0]).toContain(s);
  }
  expect(rows[1]).toContain('第2程');
  for (const s of ['二等 无', '一等 有']) {
    expect(rows[1]).toContain(s);
  }
});

test('TransferList：普速车席别用中文名，不显示原始码（D77）', () => {
  const p = plan();
  p.legs[0] = { ...p.legs[0]!, seats: { RW: '1', YW: '14', YZ: '有', GR: '无' } };
  p.legs[1] = { ...p.legs[1]!, seats: {} };
  const { container } = render(<TransferList groups={groups([p])} {...priceProps} />);

  // 卡片层：短名（软卧 / 硬卧 / 硬座 本就短，高软是「高级软卧」的简称）
  const row = container.querySelector('.seatrow')!.textContent ?? '';
  expect(row).toContain('软卧 1 张');
  expect(row).toContain('硬卧 14 张');
  expect(row).toContain('硬座 有');
  expect(row).toContain('高软 无');
  // 不能出现原始码
  expect(row).not.toMatch(/RW|YW|YZ|GR/);

  // 展开详情用全名，简称能查回全称
  expandDetails();
  expect(screen.getAllByText('高级软卧 无').length).toBeGreaterThan(0);
});

test('TransferList：超长等待标记', () => {
  render(<TransferList groups={groups([plan({ waitMinutes: 200 })])} {...priceProps} />);
  expect(screen.getByText('超长等待')).toBeTruthy();
});

// ── 价格 ─────────────────────────────────────────────────
test('TransferList：两程价格都查到时显示二等座参考价与分解', () => {
  render(
    <TransferList
      groups={groups([plan()])}
      {...priceProps}
      prices={{ '1|01|05': { O: 300 }, '2|01|04': { O: 280 } }}
    />,
  );
  expect(screen.getByText('二等座参考价 ¥580')).toBeTruthy();
  expect(screen.getByText('¥300 + ¥280')).toBeTruthy();
});

test('TransferList：只查到一程时提示展开两程查价', () => {
  render(
    <TransferList groups={groups([plan()])} {...priceProps} prices={{ '1|01|05': { O: 300 } }} />,
  );
  expect(screen.queryByText(/参考价/)).toBeNull();
  expect(screen.getByText('展开两程查价')).toBeTruthy();
});

// 回归：流式到达的新枢纽面板必须自动展开（defaultActiveKey 只在挂载时生效，
// 会让后到的枢纽默认折叠，用户看不到自动查好的参考价）。
test('TransferList：流式新增枢纽自动展开', async () => {
  const { rerender } = render(<TransferList groups={groups([plan()])} {...priceProps} />);
  expect(screen.getAllByText('G1').length).toBeGreaterThan(0); // 首个枢纽已展开，卡片可见

  const second = plan({
    middleStation: '郑州东',
    firstTrainCode: 'G5',
    secondTrainCode: 'G6',
    legs: [
      { trainCode: 'G5', trainNo: '5', startStation: '北京南', endStation: '郑州东', fromStation: '北京南', toStation: '郑州东', startTime: '07:00', arriveTime: '10:00', duration: '03:00', fromStationNo: '01', toStationNo: '04', seatTypes: 'POMO', seats: { ZE: '有' } },
      { trainCode: 'G6', trainNo: '6', startStation: '郑州东', endStation: '上海虹桥', fromStation: '郑州东', toStation: '上海虹桥', startTime: '10:40', arriveTime: '13:00', duration: '02:20', fromStationNo: '01', toStationNo: '03', seatTypes: 'POMO', seats: { ZE: '有' } },
    ],
  });
  rerender(<TransferList groups={groups([plan(), second])} {...priceProps} />);
  // 后到的郑州东面板也自动展开
  await waitFor(() => expect(screen.getAllByText('G5').length).toBeGreaterThan(0));
});

test('TransferList：未查价的程显示「查价」按钮', () => {
  render(<TransferList groups={groups([plan()])} {...priceProps} />);
  expandDetails();
  expect(screen.getAllByRole('button', { name: '查价' })).toHaveLength(2);
});

test('TransferList：点「查价」触发回调', () => {
  const onQueryPrice = vi.fn();
  render(<TransferList groups={groups([plan()])} {...priceProps} onQueryPrice={onQueryPrice} />);
  expandDetails();
  screen.getAllByRole('button', { name: '查价' })[0]!.click();
  expect(onQueryPrice).toHaveBeenCalledWith('1', '01', '05', '2026-10-07', 'POMO');
});

test('TransferList：折叠详情时保留车次、等待风险和两程余票，不自动查价', () => {
  const onQueryPrice = vi.fn();
  const { container } = render(<TransferList groups={groups([plan({ waitMinutes: 10 })])} {...priceProps} onQueryPrice={onQueryPrice} />);
  expect(container.querySelector('.plan__codes')?.textContent).toBe('G1 → G2');
  expect(screen.getByText('低于换乘下限')).toBeTruthy();
  // 卡片层用短名（D77）
  const rows = [...container.querySelectorAll('.seatrow')].map((r) => r.textContent ?? '');
  expect(rows[0]).toContain('二等 有');
  expect(rows[1]).toContain('二等 无');
  expect(container.querySelector('details')?.open).toBe(false);
  // jsdom 不计算 details 的原生可见性；闭合状态断言 open，隐藏效果另用浏览器验证。
  expandDetails();
  expect(container.querySelector('details')?.open).toBe(true);
  expect(screen.getAllByRole('button', { name: '查价' })).toHaveLength(2);
  expect(onQueryPrice).not.toHaveBeenCalled();
});

// ── 每程查价：方案1 对齐小表 ──────────────────────────────
test('TransferList：每程价格按固定席别序排成多行表格（方案1）', () => {
  const { container } = render(
    <TransferList
      groups={groups([plan()])}
      {...priceProps}
      prices={{ '1|01|05': { O: 300, M: 450, '9': 900 }, '2|01|04': { O: 280 } }}
    />,
  );
  expandDetails();
  const lists = container.querySelectorAll('.price-list');
  expect(lists).toHaveLength(2);
  // 第一程：固定序 商务→一等→二等
  expect([...lists[0]!.querySelectorAll('.price-name')].map((n) => n.textContent))
    .toEqual(['商务座', '一等座', '二等座']);
  expect([...lists[0]!.querySelectorAll('.price-amount')].map((n) => n.textContent))
    .toEqual(['¥900', '¥450', '¥300']);
  // 第二程只有二等座
  expect([...lists[1]!.querySelectorAll('.price-name')].map((n) => n.textContent)).toEqual(['二等座']);
});

// 回归：价格小表的标题行在多程并列时指明「这份价是哪一程的」
test('TransferList：价格小表带标题行，标明车次与上下车站', () => {
  const { container } = render(
    <TransferList
      groups={groups([plan()])}
      {...priceProps}
      prices={{ '1|01|05': { O: 300 }, '2|01|04': { O: 280 } }}
    />,
  );
  expandDetails();
  const heads = [...container.querySelectorAll('.leg-price-head')].map((n) => n.textContent);
  expect(heads).toEqual(['G1 · 北京南 → 南京南', 'G2 · 南京南 → 上海虹桥']);
});

// ── 方案B 分组面板：每程价格独立成卡 ──────────────────────
test('TransferList：每程价格包在 .leg-price 容器内（方案B）', () => {
  const { container } = render(
    <TransferList
      groups={groups([plan()])}
      {...priceProps}
      prices={{ '1|01|05': { O: 300 }, '2|01|04': { O: 280 } }}
    />,
  );
  expandDetails();
  const boxes = container.querySelectorAll('.leg-price');
  expect(boxes).toHaveLength(2);
  expect(boxes[0]!.querySelector('.price-list')).toBeTruthy();
});

test('TransferList：二等座价格行高亮（方案B）', () => {
  const { container } = render(
    <TransferList
      groups={groups([plan()])}
      {...priceProps}
      prices={{ '1|01|05': { O: 300, M: 450 } }}
    />,
  );
  expandDetails();
  const refRow = container.querySelector('.price-row--ref');
  expect(refRow?.querySelector('.price-name')?.textContent).toBe('二等座');
  expect(container.querySelectorAll('.price-row--ref')).toHaveLength(1);
});

// ── 接驳入口（D69：两条通路共用同一套展示）───────────────
test('TransferList：同城异站换乘给出「查接驳」按钮（D69）', () => {
  render(<TransferList groups={groups([crossPlan()])} {...priceProps} />);
  expect(screen.getByRole('button', { name: /查接驳/ })).toBeTruthy();
});

test('TransferList：同站换乘不显示接驳区（D69）', () => {
  render(<TransferList groups={groups([plan()])} {...priceProps} />);
  expect(screen.queryByRole('button', { name: /查接驳/ })).toBeNull();
});

test('TransferList：换乘站名无法反查站码 → 按钮禁用并提示（T62）', () => {
  const p = crossPlan();
  p.legs = [
    { ...p.legs[0]!, toStation: '不存在的站' },
    { ...p.legs[1]!, fromStation: '另一个不存在的站' },
  ];
  render(<TransferList groups={groups([p])} {...priceProps} />);
  const btn = screen.getByRole('button', { name: /查接驳/ }) as HTMLButtonElement;
  expect(btn.disabled).toBe(true);
  expect(screen.getByText(/未识别换乘站/)).toBeTruthy();
});
