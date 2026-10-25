/**
 * 查询编排 —— 直达 + 官方基线（单次请求）
 *
 * 前端只发两次请求，各为独立 Worker invocation，不与上游扇出。
 *
 * 流程（产品方案第四节）：
 *   段 A：直达
 *   段 B：官方中转基线（`hubs=[]`，即 12306 官网的截断结果）
 *
 * ⚠️ **2026-10-25 收缩范围**：「查中转」只给官方方案，**不再从 `middleStationList`
 * 抽候选枢纽逐段补查**。原「官方种子 + 内置兜底逐枢纽枚举」是让中转结果多于官网的
 * 手段，但它直接违反「只给官方方案」的产品定位；需要更多方案时改用「自研中转」
 * （用户自选 1~2 个枢纽，见 `selfbuilt-query.ts`）。
 *
 * 失败处理（T13/T14）：真错误 → 回调 error；空 data 不算错误。
 */

import type {
  FetchResult,
  LeftTicketData,
  SegmentItem,
  TransferData,
  UpstreamEnvelope,
} from '../../shared/types.ts';
import type { TransferResponse } from './api.ts';

/** 编排所需的最小 API 接口（便于测试注入） */
export interface QueryApi {
  leftTicket(p: { from: string; to: string; date: string }): Promise<FetchResult<UpstreamEnvelope<LeftTicketData>>>;
  transfer(p: { from: string; to: string; date: string; hubs: string[] }): Promise<TransferResponse>;
}

/** 一次查询的参数 */
export interface RunQueryParams {
  from: string;
  to: string;
  date: string;
}

export interface BaselineResult {
  ok: boolean;
  items: Array<SegmentItem<UpstreamEnvelope<TransferData>>>;
  error?: string;
}

export interface QueryResult {
  baseline: BaselineResult;
}

/** 回调集合 */
export interface RunQueryHooks {
  onDirect?: (r: FetchResult<UpstreamEnvelope<LeftTicketData>>) => void;
  onBaseline?: (r: BaselineResult) => void;
  onDone?: (r: QueryResult) => void;
}

/** 区分整次请求失败与单个枢纽失败，成功的空 data 不算错误。 */
function transferError(r: TransferResponse): string | null {
  if (!r.ok) return r.error ?? '中转查询失败';
  const errors = (r.items ?? [])
    .filter((item) => !item.ok)
    .map((item) => `${item.key || '官方基线'}：${item.error ?? '查询失败'}`);
  return errors.length ? errors.join('；') : null;
}

/** 执行一次查询：直达 + 官方中转基线。 */
export async function runQuery(
  p: RunQueryParams,
  api: QueryApi,
  hooks: RunQueryHooks = {},
): Promise<QueryResult> {
  const { from, to, date } = p;

  // ── 段 A：直达 ──────────────────────────────────────
  let direct: FetchResult<UpstreamEnvelope<LeftTicketData>>;
  try {
    direct = await api.leftTicket({ from, to, date });
  } catch (e) {
    direct = { ok: false, error: String(e) };
  }
  hooks.onDirect?.(direct);

  // ── 段 B：官方中转基线 ──────────────────────────────
  let baseline: BaselineResult;
  try {
    const r = await api.transfer({ from, to, date, hubs: [] });
    const error = transferError(r);
    baseline = { ok: !error, items: r.items ?? [], ...(error ? { error } : {}) };
  } catch (e) {
    baseline = { ok: false, items: [], error: String(e) };
  }
  hooks.onBaseline?.(baseline);

  const done = { baseline };
  hooks.onDone?.(done);
  return done;
}
