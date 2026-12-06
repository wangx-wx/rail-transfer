/**
 * 决策常量 —— 前端与 Worker 共享
 *
 * 来源：spec/产品方案.md（D-xx）与 spec/技术方案.md（T-xx）。
 * 修改此处等于修改决策，须同步更新两份 spec 文档。
 */

// ── 上游接口白名单（T3：不做开放代理）──────────────────────
export const KYFW = 'https://kyfw.12306.cn';
export const SEARCH_12306 = 'https://search.12306.cn';

/** 允许 Worker 转发的上游路径（T3）。白名单之外一律拒绝。 */
export const ALLOWED_PATHS = [
  '/otn/leftTicket/init',
  '/otn/leftTicket/queryG',
  '/lcquery/queryG',
  '/otn/czxx/queryByTrainNo',
  '/otn/leftTicket/queryTicketPrice',
  '/otn/queryTrainInfo/query',
] as const;

/** 伪装 UA —— 12306 对无 UA 请求会返回 error.html */
export const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── 换乘时间窗（D13 / D14 / D17）──────────────────────────
/** 同站换乘最小等待（分钟） */
export const MIN_WAIT_SAME_STATION = 15;
/** 同城异站换乘最小等待（分钟） */
export const MIN_WAIT_CROSS_STATION = 60;
/** 超过此等待标记「超长等待」并默认折叠（分钟） */
export const LONG_WAIT_THRESHOLD = 120;
/** 低于此等待打风险标记（分钟） */
export const RISK_WAIT_THRESHOLD = 20;

// ── 请求编排（D37 / T11 / T12）────────────────────────────
/** Workers Free 版子请求上限，缓存调用共享此配额（4.1） */
export const MAX_SUBREQUESTS = 50;

// ── 预售期（D32）─────────────────────────────────────────
/** 可查询的最大天数（今天 ~ 今天+14） */
export const PRESALE_DAYS = 14;

// ── 枢纽选留（T40 落实；2026-10-13）──────────────────────
/**
 * 几何硬砍线：枢纽绕行比值（`(起→枢纽 + 枢纽→终) ÷ 起→终` 直线距离）**大于**此值
 * 就整个剔除，**枚举前生效、零请求**。`1.6` 只砍「先往反方向跑再折回」的枢纽
 * （如北京→上海经武汉 ≈ 1.64），保留弯曲干线的合理入口（北京→昆明留 28 个）。
 * 缺坐标不砍（宁可多查）。见 spec/技术方案.md T40。
 */
export const MAX_HUB_DETOUR_RATIO = 1.6;

/** 枢纽排序后最多保留几个（兜底，防大池溢出）；真正收缩主要靠 MAX_HUB_DETOUR_RATIO */
export const MAX_HUBS = 12;

/**
 * 几何硬砍后的**保底枢纽数**：硬砍后不足此数时，按比值补回最接近的。
 *
 * ⚠️ 短途 OD（如 广州→长沙）的所有枢纽几何上都偏离直线，`MAX_HUB_DETOUR_RATIO`
 * 会把它们砍光（实测剩 0 个），必须保底。长 OD 硬砍结果远多于 4，不受影响。
 */
export const MIN_HUBS = 4;

/** 加权排序的绕行惩罚（分钟，D63）：疑似绕远方案在排序里加此惩罚 */
export const DETOUR_PENALTY_MINUTES = 60;

// ── 席别（D9 / D26）──────────────────────────────────────
/**
 * 中转「参考价」合计所用的席别码（二等座 `O`）。
 *
 * ⚠️ 这是**价格接口的席别码**（见 `SEAT_CODE_NAME`），不是界面码 `ZE`。
 * 席别筛选已移除（D41），参考价固定按二等座合计。
 */
export const REFERENCE_SEAT_CODE = 'O';

/**
 * 席别码 → 中文名（**12306 官方表**，取自 `queryLeftTicket_end_js.js` 的
 * `seatTypeCodeForName`）。
 *
 * 用于把 `queryTicketPrice` 返回的席别码转成可读名（含普速车的数字码）。
 * 无座有两个码：`WZ`（高铁）与 `W`（普速）。
 */
export const SEAT_CODE_NAME: Record<string, string> = {
  '9': '商务座',
  P: '特等座',
  M: '一等座',
  O: '二等座',
  D: '优选一等座',
  S: '二等包座',
  '6': '高级软卧',
  I: '一等卧',
  J: '二等卧',
  '4': '软卧',
  '3': '硬卧',
  F: '动卧',
  A: '高级动卧',
  '2': '软座',
  '1': '硬座',
  H: '其他',
  WZ: '无座',
  W: '无座',
};

// ── leftTicket 响应列位映射 ──────────────────────────────
/**
 * leftTicket/queryG 的 `result[]` 是 58 列 `|` 分隔字符串。
 * 以下为座位余票列（0-indexed）。
 *
 * 列位来源（**权威**）：12306 官方前端 `queryLeftTicket_end_js.js` 逐列赋值
 *   `gg_num=da[20]` `gr_num=da[21]` `qt_num=da[22]` `rw_num=da[23]` `rz_num=da[24]`
 *   `tz_num=da[25]` `wz_num=da[26]` `yb_num=da[27]` `yw_num=da[28]` `yz_num=da[29]`
 *   `ze_num=da[30]` `zy_num=da[31]` `swz_num=da[32]` `srrb_num=da[33]`
 * 并用实网样本交叉验证（`test/fixtures/left-ticket-soft-sleeper.json`：
 * K507 `seatTypes=3411` 含软卧码 `4`，第 23 列为 `2`）。
 *
 * ⚠️ 2026-11-15 修正：此前 23 列误标为「高级软卧」、33 列误标为「特等座」。
 * 33 列实为 `srrb_num`（官方 `SRRB_→F`，即**动卧**），特等座在 25 列。
 * D77 规定只解析 8 个常见席别，特等座/软座/动卧等不入列，故此处不收录 25/33。
 *
 * 值为「无」表示无票，纯数字表示余票数，其他（如「有」）表示有票但未公开数量。
 */
/** 座位列定义 */
export interface SeatColumn {
  /** leftTicket result[] 的列索引（0-indexed） */
  index: number;
  /** 席别编码 */
  code: string;
  /** 席别中文名 */
  name: string;
  /** 是否已用实测样本确认（false = 经典映射推测，待反推） */
  confirmed: boolean;
}

export const SEAT_COLUMNS: readonly SeatColumn[] = [
  { index: 26, code: 'WZ', name: '无座', confirmed: true },
  { index: 29, code: 'YZ', name: '硬座', confirmed: true },
  { index: 28, code: 'YW', name: '硬卧', confirmed: true },
  { index: 23, code: 'RW', name: '软卧', confirmed: true },
  { index: 21, code: 'GR', name: '高级软卧', confirmed: true },
  { index: 32, code: 'SWZ', name: '商务座', confirmed: true },
  { index: 31, code: 'ZY', name: '一等座', confirmed: true },
  { index: 30, code: 'ZE', name: '二等座', confirmed: true },
];

/** 列位映射中其他字段（非座位） */
export const COL = {
  secretStr: 0,
  trainNo: 2,
  trainCode: 3,
  /** 始发站码（非上车站） */
  startStationCode: 4,
  /** 终到站码（非下车站） */
  endStationCode: 5,
  /** 上车站码 */
  fromStationCode: 6,
  /** 下车站码 */
  toStationCode: 7,
  startTime: 8,
  arriveTime: 9,
  duration: 10,
  trainDate: 13,
  fromStationNo: 16,
  toStationNo: 17,
  /** 该车次的席别码串（如 `9MOO` / `1341`）；查价接口的 `seat_types` 参数来源 */
  seatTypes: 35,
  /** 车次特性标识位（`5#1#Q0304#...`：智/复/静/馨/动感号/铺/敬） */
  dwFlag: 46,
} as const;

/** 无票标记 */
export const NO_TICKET = '无';
