/**
 * 取数层 —— 与代理层分离（D3），环境无关
 *
 * 只用全局 `fetch` 与 `headers.getSetCookie()`，这两个在 Node 24 与
 * Cloudflare Workers 都原生可用，所以同一份代码本地与线上通用。
 *
 * 职责边界（T1 薄管道）：本层把上游响应的**原始 JSON** 取回来，
 * **不做业务解析**（解析在前端）。只负责区分「真错误」与「正常空结果」（T14）。
 */

import { KYFW, SEARCH_12306, UA, COL } from '../shared/constants.ts';
import type { FetchResult, UpstreamEnvelope } from '../shared/types.ts';

/** 可注入的 fetch（测试用 mock；生产用全局 fetch） */
export type FetchLike = typeof globalThis.fetch;

/** 取数层可注入依赖 */
export interface SourceDeps {
  fetchImpl?: FetchLike;
}

/** 上游请求的返回：正常拿到 Response，异常包成 `{error}` */
type RawResponse = Response | { error: string };

/** classify 的判定结果 */
export interface ClassifyResult {
  ok: boolean;
  error?: string;
  /** 是否可重试（5xx / 网络失败为 true） */
  retriable?: boolean;
}

/**
 * 提取 Set-Cookie。
 * 优先标准 `getSetCookie()`，回退合并头（部分运行时只有 `get`）。
 */
export function extractCookies(res: Response): string[] {
  const h = res.headers;
  if (typeof h.getSetCookie === 'function') {
    try {
      const list = h.getSetCookie();
      if (list && list.length) return list;
    } catch {
      /* 回退到合并头 */
    }
  }
  const merged = h.get('set-cookie');
  return merged ? [merged] : [];
}

/**
 * 判定上游响应是否为「真错误」（T14）。
 *
 * 真错误：网络失败 / HTTP 非 200 / 被 WAF 拦成 302→error.html / 非 JSON。
 * **空 data 不算错误**——5.11：`status` 永远为 true，空 data 只表示「无方案」。
 *
 * @param res 上游响应（或包装过的网络错误）
 * @param text 响应体原文
 */
export function classify(res: RawResponse, text: string): ClassifyResult {
  if ('error' in res) return { ok: false, error: `网络失败: ${res.error}`, retriable: true };

  const location = res.headers.get('location') ?? '';
  if (location.includes('error.html')) {
    return { ok: false, error: '被拦截：302 → error.html（WAF 或越界）', retriable: false };
  }
  if (res.status !== 200) {
    return { ok: false, error: `HTTP ${res.status}`, retriable: res.status >= 500 };
  }
  try {
    JSON.parse(text);
    return { ok: true };
  } catch {
    return { ok: false, error: '响应非 JSON', retriable: false };
  }
}

/**
 * 发一次上游请求，返回 `{res, text}`。
 * 网络异常不抛出，而是包成 `{error}`，交由 `classify` 统一处理。
 */
async function request(
  path: string,
  params: Record<string, string>,
  { cookie = '', fetchImpl = globalThis.fetch }: SourceDeps & { cookie?: string } = {},
): Promise<{ res: RawResponse; text: string }> {
  const url = new URL(path, KYFW);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { 'User-Agent': UA, Referer: `${KYFW}/otn/leftTicket/init` };
  if (cookie) headers.Cookie = cookie;
  try {
    const res = await fetchImpl(url.toString(), { headers, redirect: 'manual' });
    const text = await res.text();
    return { res, text };
  } catch (e) {
    return { res: { error: String(e) }, text: '' };
  }
}

/**
 * 取余票接口所需的 cookie。
 *
 * 必须先访问 init，否则 `/otn/leftTicket/*` 会被 WAF 拦成 302（产品方案 5.3）。
 *
 * ⚠️ init 返回的是 HTML 页面（text/html），**不是 JSON**，不能用 `classify`
 * （它会判「非 JSON」为错误而丢弃 cookie）。见技术方案 §5.2。
 *
 * **2026-10-13 修订 T8**：原「每次现取现用」导致**每个余票请求都先打一次 init**
 * （init 返回整个 HTML 页，比 queryG 慢得多——本地 105ms vs 26ms，线上 1~2s）。
 * 实测同一 cookie 连续 8 次可用，故改为**模块级缓存 5 分钟**（与缓存 TTL 一致）：
 * 每个枚举请求从「2 次上游请求」降到「1 次」。
 *
 * ⚠️ 缓存跨 invocation：Workers 不保证模块级变量存活（isolate 可能回收），
 * 存活时是纯收益、回收时退化为旧行为，不影响正确性。
 * 单测需在每例前调用 `resetCookieCache()` 避免串味。
 *
 * @returns `k=v; k=v` 形式的 Cookie 头；失败返回空串
 */
const COOKIE_TTL_MS = 5 * 60 * 1000;

/** 探测失败时的兜底接口名（当前线上值） */
const DEFAULT_QUERY_PATH = '/otn/leftTicket/queryG';

let cookieCache: { value: string; expires: number; queryPath: string | null } | null = null;

/** 清空 cookie 缓存（cookie 失效时重取；单测隔离用） */
export function resetCookieCache(): void {
  cookieCache = null;
}

/** 当前应使用的余票接口路径（探测不到时回退默认） */
function currentQueryPath(): string {
  return cookieCache?.queryPath ?? DEFAULT_QUERY_PATH;
}

/**
 * 从 init 的 HTML 里读出当前余票接口名。
 *
 * 12306 会不定期换名（历史上走过 `queryO` → `queryX` → `queryZ` → `queryG`），
 * 页面里 `var CLeftTicketUrl = 'leftTicket/queryG';` 是唯一权威来源。
 *
 * ⚠️ 必须严格校验：这个值会被拼进上游 URL，若放任任意字符串会导致
 * **路径污染**（被导向 `/passport/web/login` 或外部地址）。只接受
 * `leftTicket/<字母数字>` 形态，其余一律返回 null 回退默认。
 *
 * 注意页面可能被压缩成无空格、无分号的写法，故正则不锚定分隔符。
 */
export function parseQueryPath(html: string): string | null {
  const m = /CLeftTicketUrl\s*=\s*['"]([^'"]+)['"]/.exec(html);
  if (!m) return null;
  const value = m[1]!.trim();
  if (!/^leftTicket\/[A-Za-z0-9]+$/.test(value)) return null;
  return `/otn/${value}`;
}

export async function initCookie(deps: SourceDeps = {}): Promise<string> {
  const now = Date.now();
  if (cookieCache && cookieCache.expires > now) return cookieCache.value;

  const { res, text } = await request('/otn/leftTicket/init', {}, deps);
  if ('error' in res) return '';
  if (res.status !== 200) return '';
  if ((res.headers.get('location') ?? '').includes('error.html')) return '';
  const value = extractCookies(res)
    .map((s) => s.split(';')[0])
    .join('; ');
  // 接口名随 cookie 一起缓存：同一份 init 响应的两个产物，分开缓存会不一致
  const queryPath = parseQueryPath(text);
  if (value) cookieCache = { value, expires: now + COOKIE_TTL_MS, queryPath };
  return value;
}

/** 规范化直达余票乘客类型：学生票为 0X00，默认 ADULT */
function normalizeLeftTicketPurpose(code?: string): 'ADULT' | '0X00' {
  const v = String(code ?? '').trim().toUpperCase();
  return v === '0X00' || v === '0X' ? '0X00' : 'ADULT';
}

/** 规范化官方中转乘客类型：学生票为 0X，默认 00 */
function normalizeTransferPurpose(code?: string): '00' | '0X' {
  const v = String(code ?? '').trim().toUpperCase();
  return v === '0X' || v === '0X00' ? '0X' : '00';
}

/** 规范化官方中转分页偏移量：非负整数字符串，默认 '0' */
function normalizeResultIndex(value?: string | number): string {
  const n = Number.parseInt(String(value ?? '0'), 10);
  return Number.isFinite(n) && n >= 0 ? String(n) : '0';
}

/** 规范化官方中转是否包含无座：默认 'N' */
function normalizeShowWZ(value?: string | boolean): 'Y' | 'N' {
  if (value === true) return 'Y';
  return String(value ?? '').trim().toUpperCase() === 'Y' ? 'Y' : 'N';
}

/** 查询余票（直达）的参数 */
export interface LeftTicketParams extends SourceDeps {
  from: string;
  to: string;
  /** 'YYYY-MM-DD' */
  date: string;
  /** 乘客类型：'ADULT'（默认）或 '0X00'（学生票） */
  purposeCodes?: string;
}

/**
 * 查询余票（直达）。
 *
 * 城市粒度（D6）：传城市代表站码即可，**服务端自动展开全城**（产品方案 5.2）。
 *
 * cookie 复用（2026-10-13 修订 T8）：复用缓存 cookie，省掉每次的 init 往返。
 * 若复用后被拦（302→error.html，cookie 可能已失效），**清缓存重取并重试一次**。
 *
 * 接口名探测（2026-11-15）：路径不再写死 `queryG`，改用 init 页面里的
 * `CLeftTicketUrl`（见 `parseQueryPath`）；读不到时回退 `queryG`。
 */
export async function fetchLeftTicket({
  from,
  to,
  date,
  purposeCodes,
  fetchImpl = globalThis.fetch,
}: LeftTicketParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const purpose = normalizeLeftTicketPurpose(purposeCodes);
  const attempted = async (
    cookie: string,
    path: string,
  ): Promise<{ blocked: boolean; result: FetchResult<UpstreamEnvelope<unknown>> }> => {
    const { res, text } = await request(
      path,
      {
        'leftTicketDTO.train_date': date,
        'leftTicketDTO.from_station': from,
        'leftTicketDTO.to_station': to,
        purpose_codes: purpose,
      },
      { cookie, fetchImpl },
    );
    const c = classify(res, text);
    if (!c.ok) return { blocked: c.error?.includes('error.html') ?? false, result: { ok: false, error: c.error ?? '未知错误' } };
    return { blocked: false, result: { ok: true, data: JSON.parse(text) } };
  };

  const cookie = await initCookie({ fetchImpl });
  const first = await attempted(cookie, currentQueryPath());
  if (!first.blocked) return first.result;

  // cookie 可能已失效：清缓存、重取，再试一次
  resetCookieCache();
  const fresh = await initCookie({ fetchImpl });
  if (fresh === cookie) return first.result; // 没取到新 cookie，不空转
  return (await attempted(fresh, currentQueryPath())).result;
}

/** 查询单个枢纽中转方案的参数 */
export interface TransferParams extends SourceDeps {
  from: string;
  to: string;
  date: string;
  /** 枢纽站码；空串 = 官方默认 Top-N */
  hub?: string;
  /** 原生分页偏移量（默认 '0'，翻页传上一页返回的 data.result_index） */
  resultIndex?: string | number;
  /** 是否包含无座中转（'N' 默认 / 'Y'） */
  isShowWZ?: string | boolean;
  /** 乘客类型：'00'（成人默认）或 '0X'（学生票） */
  purposeCodes?: string;
}

/**
 * 查询单个枢纽的中转方案。
 *
 * 城市覆盖（D19/T35，已实测确认）：传城市代表站码即可，上游会覆盖同城其他车站，无需逐站查询。
 * ⚠️ `middle_station` 传空 = 官方默认 Top-N；传枢纽码 = 强制枚举该枢纽（核心价值）。
 */
export async function fetchTransfer({
  from,
  to,
  date,
  hub = '',
  resultIndex,
  isShowWZ,
  purposeCodes,
  fetchImpl = globalThis.fetch,
}: TransferParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const { res, text } = await request(
    '/lcquery/queryG',
    {
      train_date: date,
      from_station_telecode: from,
      to_station_telecode: to,
      middle_station: hub,
      result_index: normalizeResultIndex(resultIndex),
      can_query: 'Y',
      isShowWZ: normalizeShowWZ(isShowWZ),
      purpose_codes: normalizeTransferPurpose(purposeCodes),
      channel: 'E',
    },
    { fetchImpl },
  );
  const c = classify(res, text);
  if (!c.ok) return { ok: false, error: c.error ?? '未知错误' };
  return { ok: true, data: JSON.parse(text) };
}

/** 批量查询多个枢纽的参数 */
export interface TransferBatchParams extends SourceDeps {
  from: string;
  to: string;
  date: string;
  hubs: string[];
  resultIndex?: string | number;
  isShowWZ?: string | boolean;
  purposeCodes?: string;
}

/**
 * 批量查询多个枢纽（供 `/api/transfer` 扇出端点使用）。
 * **段内串行、不加 sleep**（T12）。单项失败不影响其余（T13）。
 */
export async function fetchTransferBatch({
  from,
  to,
  date,
  hubs,
  resultIndex,
  isShowWZ,
  purposeCodes,
  fetchImpl = globalThis.fetch,
}: TransferBatchParams): Promise<Array<{ key: string; ok: boolean; data?: unknown; error?: string }>> {
  const out: Array<{ key: string; ok: boolean; data?: unknown; error?: string }> = [];
  for (const hub of hubs) {
    const r = await fetchTransfer({ from, to, date, hub, resultIndex, isShowWZ, purposeCodes, fetchImpl });
    out.push(r.ok ? { key: hub, ok: true, data: r.data } : { key: hub, ok: false, error: r.error });
  }
  return out;
}

/** 查询经停站的参数 */
export interface StopoverParams extends SourceDeps {
  trainNo: string;
  fromStationNo: string;
  toStationNo: string;
  date: string;
}

/** 查询经停站序列（买短乘长 D24 用；产品方案 5.7）。 */
export async function fetchStopover({
  trainNo,
  fromStationNo,
  toStationNo,
  date,
  fetchImpl = globalThis.fetch,
}: StopoverParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const { res, text } = await request(
    '/otn/czxx/queryByTrainNo',
    {
      train_no: trainNo,
      from_station_telecode: fromStationNo,
      to_station_telecode: toStationNo,
      depart_date: date,
    },
    { fetchImpl },
  );
  const c = classify(res, text);
  if (!c.ok) return { ok: false, error: c.error ?? '未知错误' };
  return { ok: true, data: JSON.parse(text) };
}

/** 查询票价的参数 */
export interface PriceParams extends SourceDeps {
  trainNo: string;
  fromStationNo: string;
  toStationNo: string;
  seatTypes: string;
  date: string;
}

/** 查询票价（D20/D21：直达展示参考价，中转只查第一条）。 */
export async function fetchPrice({
  trainNo,
  fromStationNo,
  toStationNo,
  seatTypes,
  date,
  fetchImpl = globalThis.fetch,
}: PriceParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const { res, text } = await request(
    '/otn/leftTicket/queryTicketPrice',
    {
      train_no: trainNo,
      from_station_no: fromStationNo,
      to_station_no: toStationNo,
      seat_types: seatTypes,
      train_date: date,
    },
    { fetchImpl },
  );
  const c = classify(res, text);
  if (!c.ok) return { ok: false, error: c.error ?? '未知错误' };
  return { ok: true, data: JSON.parse(text) };
}

/** 按车次号模糊搜索内部编号的参数 */
export interface TrainSearchParams extends SourceDeps {
  keyword: string;
  /** 'YYYY-MM-DD' 或 'YYYYMMDD' */
  date: string;
}

/** 按车次号模糊搜索列车列表（获取 train_no、始发终到站等）。 */
export async function fetchTrainSearch({
  keyword,
  date,
  fetchImpl = globalThis.fetch,
}: TrainSearchParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const url = new URL('/search/v1/train/search', SEARCH_12306);
  url.searchParams.set('keyword', keyword.trim().toUpperCase());
  url.searchParams.set('date', date.replace(/-/g, ''));
  const headers: Record<string, string> = { 'User-Agent': UA, Referer: 'https://www.12306.cn/' };
  let res: RawResponse;
  let text = '';
  try {
    res = await fetchImpl(url.toString(), { headers, redirect: 'manual' });
    text = await res.text();
  } catch (e) {
    res = { error: String(e) };
  }
  const c = classify(res, text);
  if (!c.ok) return { ok: false, error: c.error ?? '未知错误' };
  return { ok: true, data: JSON.parse(text) };
}

/** 按内部编号查询完整时刻表的参数 */
export interface TrainInfoParams extends SourceDeps {
  trainNo: string;
  /** 'YYYY-MM-DD' */
  date: string;
}

/** 按内部编号查询全线经停时刻表（无需站序参数）。 */
export async function fetchTrainInfo({
  trainNo,
  date,
  fetchImpl = globalThis.fetch,
}: TrainInfoParams): Promise<FetchResult<UpstreamEnvelope<unknown>>> {
  const { res, text } = await request(
    '/otn/queryTrainInfo/query',
    {
      'leftTicketDTO.train_no': trainNo,
      'leftTicketDTO.train_date': date,
      rand_code: '',
    },
    { fetchImpl },
  );
  const c = classify(res, text);
  if (!c.ok) return { ok: false, error: c.error ?? '未知错误' };
  return { ok: true, data: JSON.parse(text) };
}

export { COL };
