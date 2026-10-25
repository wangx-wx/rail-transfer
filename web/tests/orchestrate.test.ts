/**
 * 编排层单测（T21）
 * 运行：npm test
 *
 * ⚠️ 2026-10-25：段 B..（逐枢纽补查）已删除——「查中转」只给官方基线。
 * 原 `chunkHubs` / `buildHubList` 及相关用例一并移除。
 */

import { test, expect } from 'vitest';

import { runQuery } from '../lib/orchestrate.ts';
import type { QueryApi } from '../lib/orchestrate.ts';
import type { LeftTicketData, TransferData, UpstreamEnvelope } from '../../shared/types.ts';

// ── runQuery ─────────────────────────────────────────────
/** 造一个可控的 api mock */
function mockApi({ baselineHubs = [] }: { baselineHubs?: string[] } = {}): QueryApi & {
  calls: { leftTicket: Array<{ from: string; to: string; date: string }>; transfer: Array<{ hubs: string[] }> };
} {
  const calls = {
    leftTicket: [] as Array<{ from: string; to: string; date: string }>,
    transfer: [] as Array<{ hubs: string[] }>,
  };
  return {
    calls,
    async leftTicket(p) {
      calls.leftTicket.push(p);
      return { ok: true, data: { data: { result: [] } } as UpstreamEnvelope<LeftTicketData> };
    },
    async transfer(p) {
      calls.transfer.push({ hubs: p.hubs });
      return {
        ok: true,
        items: [
          { key: '', ok: true, data: { data: { middleStationList: baselineHubs } } as UpstreamEnvelope<TransferData> },
        ],
      };
    },
  };
}

test('runQuery：先查直达，再查基线', async () => {
  const api = mockApi({ baselineHubs: ['BME#白马北'] });
  await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api, {});
  expect(api.calls.leftTicket).toHaveLength(1);
  expect(api.calls.transfer).toHaveLength(1);
  expect(api.calls.transfer[0]!.hubs).toEqual([]); // 只有基线，不再补查枢纽
});

test('runQuery：回调顺序 —— onDirect → onBaseline → onDone', async () => {
  const api = mockApi({ baselineHubs: ['NKH#南京南'] });
  const order: string[] = [];
  await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api, {
    onDirect: () => order.push('direct'),
    onBaseline: () => order.push('baseline'),
    onDone: () => order.push('done'),
  });
  expect(order).toEqual(['direct', 'baseline', 'done']);
});

test('runQuery：不再逐枢纽补查——中转只发 1 次请求', async () => {
  const api = mockApi({ baselineHubs: [] });
  const r = await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api);
  expect(api.calls.transfer).toHaveLength(1);
  expect(r.baseline.ok).toBe(true);
});

test('runQuery：API 返回 ok:false 时基线保留失败原因', async () => {
  const api = mockApi();
  api.transfer = async () => ({ ok: false, error: '口令错误' });
  await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api, {
    onBaseline: (b) => {
      expect(b.ok).toBe(false);
      expect(b.error).toBe('口令错误');
    },
  });
});

test('runQuery：基线单项失败不伪装为成功', async () => {
  const api = mockApi();
  api.transfer = async () => ({ ok: true, items: [{ key: '', ok: false, error: 'HTTP 503' }] });
  const result = await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api, {
    onBaseline: (b) => {
      expect(b.ok).toBe(false);
      expect(b.error).toContain('HTTP 503');
    },
  });
  expect(result.baseline.ok).toBe(false);
});

test('runQuery：基线抛错保留 error，不抛出', async () => {
  const api: QueryApi = {
    async leftTicket() {
      return { ok: true, data: { data: { result: [] } } };
    },
    async transfer() {
      throw new Error('网络连接失败');
    },
  };
  const r = await runQuery({ from: 'VNP', to: 'AOH', date: '2026-10-07' }, api);
  expect(r.baseline.ok).toBe(false);
  expect(r.baseline.error).toContain('网络连接失败');
});
