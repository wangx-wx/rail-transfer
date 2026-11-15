/**
 * 解析层单测（T21：只测纯函数）
 * 运行：npm test
 */

import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  parseTrainRow,
  parseLeftTicket,
  parseTransfer,
  parseTransferItem,
  parsePrice,
} from '../lib/parse.ts';
import type {
  LeftTicketData,
  RawMiddleItem,
  TransferData,
  UpstreamEnvelope,
} from '../../shared/types.ts';

/** 读固化样本 */
function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)), 'utf8'),
  ) as T;
}

type LeftTicketFixture = UpstreamEnvelope<LeftTicketData> & { data: LeftTicketData & { result: string[] } };
type TransferFixture = UpstreamEnvelope<TransferData> & { data: TransferData & { middleList: RawMiddleItem[] } };

const leftFixture = () => fixture<LeftTicketFixture>('left-ticket-55.json');
const transferFixture = () => fixture<TransferFixture>('transfer-10.json');

test('parseTrainRow：解出车次基本字段与座位', () => {
  const row = leftFixture().data.result[0]!;
  const t = parseTrainRow(row);

  expect(t.trainCode).toBe('G531');
  expect(t.trainNo).toBe('240000G53108');
  expect(t.fromStation).toBe('VNP');
  expect(t.toStation).toBe('AOH');
  expect(t.startTime).toBe('06:08');
  expect(t.arriveTime).toBe('12:04');
  expect(t.fromStationNo).toBe('01');
  expect(t.toStationNo).toBe('13');

  const ze = t.seats.find((s) => s.code === 'ZE')!;
  expect(ze.name).toBe('二等座');
  expect(ze.raw).toBe('无');
  expect(ze.available).toBe(false);
});

test('parseTrainRow：数字余票 → count，无票 → available=false', () => {
  const t = parseLeftTicket(leftFixture()).trains.find((x) => x.trainCode === 'G547')!;
  const ze = t.seats.find((s) => s.code === 'ZE')!;
  expect(ze.available).toBe(true);
  expect(ze.count).toBe(1);
});

test('parseTrainRow：席别齐全且顺序稳定（D77 的 8 个常见席别）', () => {
  const t = parseTrainRow(leftFixture().data.result[0]!);
  expect(t.seats.map((s) => s.code)).toEqual(['WZ', 'YZ', 'YW', 'RW', 'GR', 'SWZ', 'ZY', 'ZE']);
});

/**
 * 列位映射回归测试。
 *
 * 依据：12306 官方前端 `queryLeftTicket_end_js.js` 的
 * `rw_num=da[23]` / `gr_num=da[21]` / `tz_num=da[25]` / `srrb_num=da[33]`，
 * 以及 `seatTypeCodeForName` 里 `SRRB_→F（动卧）`。
 *
 * 曾经的 bug：23 列被当成「高级软卧」、33 列被当成「特等座」，
 * 导致软卧余票被显示成高级软卧，且真实软卧在有票时被漏读。
 */
test('parseTrainRow：23 列是软卧，不是高级软卧（实网样本）', () => {
  const { trains } = parseLeftTicket(fixture<LeftTicketFixture>('left-ticket-soft-sleeper.json'));
  const k507 = trains.find((t) => t.trainCode === 'K507')!;

  const rw = k507.seats.find((s) => s.code === 'RW')!;
  expect(rw).toBeDefined();
  expect(rw.name).toBe('软卧');
  expect(rw.available).toBe(true);
  expect(rw.count).toBe(2); // K507 软卧 2 张

  // 高级软卧必须来自 21 列（该车为空），不能从 23 列抢数据
  const gr = k507.seats.find((s) => s.code === 'GR')!;
  expect(gr.name).toBe('高级软卧');
  expect(gr.raw).toBe('');
  expect(gr.available).toBe(false);
});

test('parseTrainRow：软卧「无」时 available=false，与「有票」区分', () => {
  const { trains } = parseLeftTicket(fixture<LeftTicketFixture>('left-ticket-soft-sleeper.json'));
  const k545 = trains.find((t) => t.trainCode === 'K545')!;

  const rw = k545.seats.find((s) => s.code === 'RW')!;
  expect(rw.raw).toBe('无');
  expect(rw.available).toBe(false);
});

test('SEAT_COLUMNS：不再把 33 列当特等座（33 列是动卧 srrb_num）', () => {
  const { trains } = parseLeftTicket(leftFixture());
  // 全部车次都不应产出 TZ 席别——D77 明确不解析特等座
  const tzSeats = trains.flatMap((t) => t.seats.filter((s) => s.code === 'TZ'));
  expect(tzSeats).toHaveLength(0);
});

test('parseLeftTicket：55 趟车 + stationMap', () => {
  const { trains, stationMap } = parseLeftTicket(leftFixture());
  expect(trains).toHaveLength(55);
  expect(stationMap['VNP']).toBe('北京南');
  expect(stationMap['AOH']).toBe('上海虹桥');
});

test('parseLeftTicket：空 data 是正常结果，不抛错', () => {
  const { trains, stationMap } = parseLeftTicket({ status: true, data: undefined, errorMsg: '没有查询到' });
  expect(trains).toEqual([]);
  expect(stationMap).toEqual({});
});

test('parseTransferItem：字段与布尔标记', () => {
  const plan = parseTransferItem(transferFixture().data.middleList[0]!);
  expect(typeof plan.middleStation).toBe('string');
  expect(typeof plan.waitMinutes).toBe('number');
  expect(typeof plan.totalMinutes).toBe('number');
  expect(typeof plan.sameStation).toBe('boolean');
  expect(typeof plan.sameTrain).toBe('boolean');
});

test('parseTransferItem：显示车次取自 fullList.station_train_code（非内部编号）', () => {
  const item = transferFixture().data.middleList[0]!;
  const plan = parseTransferItem(item);
  // first_train_no 是内部编号，形如 76000G873541；显示车次应形如 G8735
  expect(item.first_train_no).toMatch(/^\d/);
  expect(plan.firstTrainCode).toMatch(/^[GDCKTZ]\d+$/);
  expect(plan.firstTrainCode).toBe(item.fullList![0]!.station_train_code);
});

test('parseTransferItem：same_station "0" → 同站，"1" → 异站', () => {
  const minimal = (over: Partial<RawMiddleItem>): RawMiddleItem => ({
    from_station_name: '',
    middle_station_name: '',
    end_station_name: '',
    first_train_no: '',
    second_train_no: '',
    start_time: '',
    arrive_time: '',
    wait_time_minutes: 0,
    all_lishi_minutes: 0,
    same_station: '0',
    same_train: 'N',
    ...over,
  });

  const same = parseTransferItem(minimal({ same_station: '0' }));
  expect(same.sameStation).toBe(true);
  expect(same.sameTrain).toBe(false);

  const cross = parseTransferItem(minimal({ same_station: '1' }));
  expect(cross.sameStation).toBe(false);
});

test('parseTransferItem：同城异站方案（站名带 -，same_station="1"）', () => {
  const raw = fixture<TransferFixture>('transfer-cross-station.json');
  const item = raw.data.middleList.find((x) => x.middle_station_name.includes('-'))!;
  const plan = parseTransferItem(item);
  expect(plan.sameStation).toBe(false);
  expect(plan.middleStation).toMatch(/-/);
});

test('parseTransferItem：same_train "Y" → 同车接续', () => {
  const item: RawMiddleItem = {
    from_station_name: '',
    middle_station_name: '',
    end_station_name: '',
    first_train_no: '',
    second_train_no: '',
    start_time: '',
    arrive_time: '',
    wait_time_minutes: 0,
    all_lishi_minutes: 0,
    same_station: '0',
    same_train: 'Y',
  };
  expect(parseTransferItem(item).sameTrain).toBe(true);
});

test('parseTransfer：10 条方案 + 候选枢纽', () => {
  const { plans, middleStationList } = parseTransfer(transferFixture());
  expect(plans).toHaveLength(10);
  expect(middleStationList.length).toBeGreaterThan(0);
});

test('parseTransfer：空 data → 空方案', () => {
  const raw = fixture<UpstreamEnvelope<TransferData>>('transfer-empty.json');
  const { plans, middleStationList } = parseTransfer(raw);
  expect(plans).toEqual([]);
  expect(middleStationList).toEqual([]);
});

// ── D77 席别补全：普速车的卧铺与硬座不能被丢 ─────────────
test('parseTransferLeg：普速车的软卧/硬卧/硬座要解析出来（D77）', () => {
  const raw = fixture<TransferFixture>('transfer-slow-train.json');
  // 真实样本：北京→西安，T55 的 rw_num=1 / yw_num=14 / yz_num=有
  const item = raw.data.middleList.find((x) =>
    (x.fullList ?? []).some((l) => l.station_train_code === 'T55'),
  );
  expect(item, '夹具里应有 T55 的中转方案').toBeTruthy();

  const leg = parseTransferItem(item!).legs.find((l) => l.trainCode === 'T55')!;
  expect(leg.seats.RW).toBe('1');   // 软卧
  expect(leg.seats.YW).toBe('14');  // 硬卧
  expect(leg.seats.YZ).toBe('有');  // 硬座
});

test('parseTransferLeg：席别字段缺失时为 undefined，不伪造成空串（D77）', () => {
  const raw = fixture<TransferFixture>('transfer-slow-train.json');
  const item = raw.data.middleList.find((x) =>
    (x.fullList ?? []).some((l) => l.station_train_code === 'T55'),
  )!;
  const leg = parseTransferItem(item).legs.find((l) => l.trainCode === 'T55')!;

  // T55 是普速车，没有二等座/一等座/商务座
  expect(leg.seats.ZE).toBeUndefined();
  expect(leg.seats.ZY).toBeUndefined();
  expect(leg.seats.SWZ).toBeUndefined();
});

// ── parsePrice（按值取，键归一到席别码）──────────────────
test('parsePrice：高铁码，数字码去 A 前缀', () => {
  expect(parsePrice({ data: { O: '¥626.0', M: '¥1033.0', A9: '¥2315.0', WZ: '¥626.0', train_no: 'x' } })).toEqual({
    O: 626,
    M: 1033,
    '9': 2315,
    WZ: 626,
  });
});

test('parsePrice：普速数字码（1硬座 / 3硬卧 / 4软卧 / 6高软）', () => {
  expect(parsePrice({ data: { A1: '¥180.5', A3: '¥310.5', A4: '¥559.5', A6: '¥525.5', WZ: '¥180.5' } })).toEqual({
    '1': 180.5,
    '3': 310.5,
    '4': 559.5,
    '6': 525.5,
    WZ: 180.5,
  });
});

test('parsePrice：忽略非价格值（train_no / 纯数字内部码 / 未知码）', () => {
  expect(parsePrice({ data: { '2': '6260', train_no: '240000G53108', XX: '¥99' } })).toEqual({});
});

test('parsePrice：保留一位小数', () => {
  expect(parsePrice({ data: { O: '¥177.5' } })).toEqual({ O: 177.5 });
});

test('parsePrice：空响应 / 无 data → 空对象', () => {
  expect(parsePrice(undefined)).toEqual({});
  expect(parsePrice({})).toEqual({});
  expect(parsePrice({ data: {} })).toEqual({});
});

test('parseTransferLeg：解析站序（票价接口需要）', () => {
  const raw = transferFixture();
  const item = raw.data!.middleList![0]!;
  const plan = parseTransferItem(item);
  const leg = plan.legs[0]!;
  expect(leg.fromStationNo).toBeDefined();
  expect(leg.toStationNo).toBeDefined();
});

test('parseTransferLeg：解析 seatTypes（查价参数，来自 fullList.seat_types）', () => {
  const raw = transferFixture();
  const leg = parseTransferItem(raw.data!.middleList![0]!).legs[0]!;
  // fixture 里 G8735 的 seat_types 实测为 "POMO"
  expect(leg.seatTypes).toBe('POMO');
});

// 回归：普速车（K/T/Z/数字车次）用高铁席别码 `OM9WZ` 查价会返回空
// （12306 从左到右解析 seat_types，遇不支持码即截断）。故必须用该车次自己的码。
test('parseTrainRow：解析普速车自己的席别码（Z281 → 1431）', () => {
  const raw = fixture<UpstreamEnvelope<LeftTicketData>>('left-ticket-55.json');
  const { trains } = parseLeftTicket(raw);
  const z281 = trains.find((t) => t.trainCode === 'Z281')!;
  expect(z281.seatTypes).toBe('1431');
  // 高铁车同样带码
  const g531 = trains.find((t) => t.trainCode === 'G531')!;
  expect(g531.seatTypes).toBe('9MOO');
});

// ── lite 解析：中转路径跳过席别对象（B4）────────────────────
import { parseTrainRowLite } from '../lib/parse.ts';

test('parseTrainRowLite：除 seats 外字段与 parseTrainRow 完全一致', () => {
  const raw = fixture<UpstreamEnvelope<LeftTicketData>>('left-ticket-55.json');
  const rows = raw.data!.result!;
  for (const row of rows.slice(0, 5)) {
    const full = parseTrainRow(row);
    const lite = parseTrainRowLite(row);
    expect(lite.seats).toEqual([]);
    expect({ ...lite, seats: full.seats }).toEqual(full);
  }
});

test('parseLeftTicket：lite 选项跳过席别构造，其余不变', () => {
  const raw = fixture<UpstreamEnvelope<LeftTicketData>>('left-ticket-55.json');
  const a = parseLeftTicket(raw);
  const b = parseLeftTicket(raw, { lite: true });
  expect(b.trains).toHaveLength(a.trains.length);
  expect(b.stationMap).toEqual(a.stationMap);
  expect(b.trains[0]!.trainNo).toBe(a.trains[0]!.trainNo);
  expect(b.trains.every((t) => t.seats.length === 0)).toBe(true);
  expect(a.trains[0]!.seats.length).toBeGreaterThan(0);
});
