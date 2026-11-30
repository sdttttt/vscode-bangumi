import { getJson } from "../http";
import type { RequestCaches } from "../cache";
import { BANGUMI_CALENDAR } from "./query";
import {
    isStoredCalendar,
    isUsableCalendarDay,
    isValidCalendar,
    type BgmCalendarDay,
    type StoredCalendar,
} from "./schema";

/**
 * 落盘副本的存储键。
 *
 * @author sdttttt
 */
export const CALENDAR_STORE_KEY = "bangumiOpen.calendar";

/**
 * 落盘副本的可用时长：七天。
 *
 * bgm.tv 的故障常常持续数小时到数天，而放送表一周才变一次，所以请求失败时
 * 用上一次成功的响应顶上。满七天之后旧表开始明显失真（番季交替），宁可回退
 * 到 B 站，也不再使用它。
 *
 * @author sdttttt
 */
export const STORED_CALENDAR_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 键值存储。组合根传入 `context.globalState`，由宿主负责落盘。
 *
 * 只描述用得到的两个操作，请求层因此不必依赖 `vscode` 的类型。读回的内容
 * 一律按 `unknown` 对待，由调用方校验。
 *
 * @author sdttttt
 */
export interface KeyValueStore {
    get(key: string): unknown;
    update(key: string, value: unknown): PromiseLike<void>;
}

/**
 * 一次扩展会话使用的 Bangumi（bgm.tv）接口。
 *
 * @author sdttttt
 */
export interface BgmTvApi {
    /**
     * 获取每日放送的原始数据，七天各一组。
     *
     * 请求失败时退回落盘副本：只要它还在 {@link STORED_CALENDAR_TTL_MS} 之内，
     * 返回的就是上一次成功的响应。没有可用副本才返回 `undefined`。
     */
    getCalendar(): Promise<Array<BgmCalendarDay> | undefined>;
}

/**
 * 创建一次扩展会话使用的 Bangumi 接口。
 *
 * 失败路径保持静默：它同时被后台的提醒重试与用户打开的视图消费，何时提示
 * 由调用方决定。返回 undefined 表示本次没有可用数据。
 *
 * 失败时只返回 `undefined`，不在这里弹提示：调用方可能正在重试，也可能已经
 * 回退到另一个来源，提示应当由最终决定「怎么展示」的一层负责。
 *
 * 数据按三层取用：先看会话缓存，再出网，两者都拿不到时才读落盘副本。
 * 副本只在出网成功时写入，读回时重新校验形状，损坏或过期都不会流出去。
 * 副本顶上时不会返回 `undefined`，调用方也就不会回退到另一个来源——有数据
 * 可看就不切换，这正是落盘的目的。
 *
 * @param caches 由组合根持有的会话缓存
 * @param store 落盘副本的存放处
 * @author sdttttt
 */
export function createBgmTvApi(
    caches: RequestCaches,
    store: KeyValueStore
): BgmTvApi {
    /* 正在进行的请求去重：每日放送只有一个地址，一个槽位就够。 */
    let pendingCalendar: Promise<Array<BgmCalendarDay> | undefined> | undefined;

    /**
     * 出网取每日放送，任何一步失败都返回 `undefined`。
     */
    const fetchCalendar = async (): Promise<
        Array<BgmCalendarDay> | undefined
    > => {
        let days: unknown;
        try {
            days = await getJson<unknown>(BANGUMI_CALENDAR);
        } catch {
            return;
        }

        if (!isValidCalendar(days)) {
            return;
        }

        /*
         * 校验只保证「至少一天可用」：把坏天滤掉再缓存，结构残缺的天不会
         * 流进适配器把整页渲染炸掉——哪怕其余几天完好。
         */
        return (days as Array<BgmCalendarDay>).filter(isUsableCalendarDay);
    };

    /**
     * 落盘一份副本。
     *
     * 写盘失败不上报：副本只是失败时的退路，写不进去只意味着下一次失败时
     * 没有退路，本次的数据已经拿到手了。写成 async 是为了让存储同步抛出的
     * 错误也变成 rejection，由调用处的 `catch` 一并吞掉。
     */
    const persist = async (calendar: StoredCalendar): Promise<void> => {
        await store.update(CALENDAR_STORE_KEY, calendar);
    };

    /**
     * 读回落盘副本；没有、损坏或已满七天都返回 `undefined`。
     */
    const readStored = (): Array<BgmCalendarDay> | undefined => {
        const stored = store.get(CALENDAR_STORE_KEY);
        if (!isStoredCalendar(stored)) {
            return;
        }

        if (Date.now() - stored.fetchedAt >= STORED_CALENDAR_TTL_MS) {
            return;
        }

        /* 与新鲜响应走同一道筛子：读回的内容不因为落过盘就被信任。 */
        return stored.days.filter(isUsableCalendarDay);
    };

    return {
        getCalendar: () => {
            const cached = caches.calendar.get(BANGUMI_CALENDAR);
            if (cached) {
                return Promise.resolve(cached);
            }

            if (pendingCalendar) {
                return pendingCalendar;
            }

            const request = (async () => {
                try {
                    const days = await fetchCalendar();

                    if (days) {
                        caches.calendar.set(BANGUMI_CALENDAR, days);
                        void persist({ fetchedAt: Date.now(), days }).catch(
                            () => undefined
                        );
                        return days;
                    }

                    return readStored();
                } finally {
                    /* 在请求结算的同时清槽，顺序调用不被误复用。 */
                    pendingCalendar = undefined;
                }
            })();
            pendingCalendar = request;
            return request;
        },
    };
}
