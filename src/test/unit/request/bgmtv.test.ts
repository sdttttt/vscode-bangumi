import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getJson } from "@/request/http";
import {
    CALENDAR_STORE_KEY,
    createBgmTvApi,
    STORED_CALENDAR_TTL_MS,
    type BgmTvApi,
} from "@/request/bgmtv/api";
import { BANGUMI_CALENDAR } from "@/request/bgmtv/query";
import { useCache } from "@/request/cache";
import { bgmCalendar, bgmCalendarDay } from "@/test/mocks/fixtures/bgm";
import {
    createKeyValueStoreStub,
    type KeyValueStoreStub,
} from "@/test/mocks/ports";

vi.mock("@/request/http", () => ({
    getJson: vi.fn(),
}));

/**
 * 新建一个会话的接口：会话缓存是空的，存储沿用上一会话留下的内容。
 *
 * @author sdttttt
 */
function startSession(store: KeyValueStoreStub): BgmTvApi {
    return createBgmTvApi(
        {
            bangumi: useCache(600),
            week: useCache(60),
            calendar: useCache(3600),
        },
        store.store
    );
}

describe("getCalendar", () => {
    let api: BgmTvApi;
    let store: KeyValueStoreStub;

    beforeEach(() => {
        store = createKeyValueStoreStub();
        api = startSession(store);
    });

    afterEach(() => {
        vi.mocked(getJson).mockReset();
        vi.useRealTimers();
    });

    it("returns the calendar of a valid response", async () => {
        const payload = bgmCalendar();
        vi.mocked(getJson).mockResolvedValue(payload);

        await expect(api.getCalendar()).resolves.toEqual(payload);
    });

    it("requests the calendar endpoint", async () => {
        vi.mocked(getJson).mockResolvedValue(bgmCalendar());

        await api.getCalendar();

        expect(getJson).toHaveBeenCalledWith(BANGUMI_CALENDAR);
    });

    it("serves the second call from the cache", async () => {
        vi.mocked(getJson).mockResolvedValue(bgmCalendar());

        await api.getCalendar();
        await api.getCalendar();

        expect(getJson).toHaveBeenCalledTimes(1);
    });

    it("shares one request between concurrent calls", async () => {
        /*
         * 午夜 rollover 的提醒刷新与用户打开面板并发时，同一个地址只应发出
         * 一次请求、落盘一次。
         */
        let resolveJson: (value: unknown) => void = () => undefined;
        vi.mocked(getJson).mockReturnValue(
            new Promise(resolve => {
                resolveJson = resolve;
            })
        );

        const first = api.getCalendar();
        const second = api.getCalendar();

        resolveJson(bgmCalendar());
        await expect(Promise.all([first, second])).resolves.toEqual([
            bgmCalendar(),
            bgmCalendar(),
        ]);

        expect(getJson).toHaveBeenCalledTimes(1);
        expect(store.update).toHaveBeenCalledTimes(1);
    });

    it("returns undefined for an empty calendar", async () => {
        vi.mocked(getJson).mockResolvedValue([bgmCalendarDay({ items: [] })]);

        await expect(api.getCalendar()).resolves.toBeUndefined();
    });

    it("does not cache an unsuable calendar", async () => {
        vi.mocked(getJson).mockResolvedValue({});

        await api.getCalendar();
        await api.getCalendar();

        expect(getJson).toHaveBeenCalledTimes(2);
    });

    it("returns undefined without reporting on a network failure", async () => {
        vi.mocked(getJson).mockRejectedValue(new Error("timeout"));

        await expect(api.getCalendar()).resolves.toBeUndefined();
    });

    it("filters unusable days before caching", async () => {
        /*
         * 复现（M4，见 TODO.md）：校验只要求「至少一天可用」，坏天会随
         * 整包进缓存并在适配器里炸掉整页——哪怕其余六天完好。
         */
        vi.mocked(getJson).mockResolvedValue([
            bgmCalendarDay(),
            null,
            bgmCalendarDay({ items: [] }),
        ]);

        const days = await api.getCalendar();

        expect(days).toHaveLength(1);
    });

    it("does not store an unusable response", async () => {
        vi.mocked(getJson).mockResolvedValue({});

        await api.getCalendar();

        expect(store.update).not.toHaveBeenCalled();
    });

    describe("the stored calendar", () => {
        /** 让一次成功响应落盘。 */
        const storeACopy = async (): Promise<void> => {
            vi.mocked(getJson).mockResolvedValueOnce(bgmCalendar());
            await api.getCalendar();
        };

        /** 此后的请求一律失败。 */
        const goOffline = (): void => {
            vi.mocked(getJson).mockRejectedValue(new Error("timeout"));
        };

        it("stores a successful response with the time it was fetched", async () => {
            const payload = bgmCalendar();
            vi.mocked(getJson).mockResolvedValue(payload);

            await api.getCalendar();

            expect(store.update).toHaveBeenCalledTimes(1);
            expect(store.update).toHaveBeenCalledWith(CALENDAR_STORE_KEY, {
                fetchedAt: expect.any(Number),
                days: payload,
            });
        });

        it("does not read the store while the cache is fresh", async () => {
            vi.mocked(getJson).mockResolvedValue(bgmCalendar());
            await api.getCalendar();

            await api.getCalendar();

            expect(getJson).toHaveBeenCalledTimes(1);
            expect(store.get).not.toHaveBeenCalled();
            expect(store.update).toHaveBeenCalledTimes(1);
        });

        it("serves the stored calendar when the request fails in a later session", async () => {
            await storeACopy();

            /* 新会话：会话缓存是空的，网络也不通了。 */
            const later = startSession(store);
            goOffline();

            await expect(later.getCalendar()).resolves.toEqual(bgmCalendar());
        });

        it("serves the stored calendar once the cache has expired", async () => {
            vi.useFakeTimers();
            await storeACopy();

            vi.advanceTimersByTime(3_600_000);
            goOffline();

            await expect(api.getCalendar()).resolves.toEqual(bgmCalendar());
        });

        it("serves the stored calendar until seven days have passed", async () => {
            vi.useFakeTimers();
            await storeACopy();
            goOffline();

            /* 七天之内都算可用，满七天就过期。 */
            vi.setSystemTime(Date.now() + STORED_CALENDAR_TTL_MS - 1);
            await expect(api.getCalendar()).resolves.toEqual(bgmCalendar());

            vi.setSystemTime(Date.now() + 1);
            await expect(api.getCalendar()).resolves.toBeUndefined();

            /* 过期只是不再使用，副本本身留着等下一次成功覆盖。 */
            expect(store.values.has(CALENDAR_STORE_KEY)).toBe(true);
        });

        it("drops unusable days from the stored calendar", async () => {
            store.values.set(CALENDAR_STORE_KEY, {
                fetchedAt: Date.now(),
                days: [bgmCalendarDay(), null, bgmCalendarDay({ items: [] })],
            });
            goOffline();

            await expect(api.getCalendar()).resolves.toEqual([
                bgmCalendarDay(),
            ]);
        });

        it.each([
            ["a value without a fetch time", { days: bgmCalendar() }],
            [
                "a fetch time that is not a number",
                { fetchedAt: "yesterday", days: bgmCalendar() },
            ],
            ["a calendar without a usable day", { fetchedAt: 1, days: [] }],
            ["a value that is not an object", "cached"],
        ])("ignores %s", async (name, stored) => {
            store.values.set(CALENDAR_STORE_KEY, stored);
            goOffline();

            await expect(api.getCalendar(), name).resolves.toBeUndefined();
        });

        it("keeps the fresh calendar when the store rejects the write", async () => {
            vi.mocked(getJson).mockResolvedValue(bgmCalendar());
            store.update.mockRejectedValue(new Error("disk full"));

            /*
             * 写盘失败只能静默：rejection 若逃出去成为 unhandled rejection，
             * Vitest 会让整个运行失败。
             */
            await expect(api.getCalendar()).resolves.toEqual(bgmCalendar());
        });

        it("keeps the fresh calendar when the store throws", async () => {
            vi.mocked(getJson).mockResolvedValue(bgmCalendar());
            store.update.mockImplementation(() => {
                throw new Error("disposed");
            });

            await expect(api.getCalendar()).resolves.toEqual(bgmCalendar());
        });
    });
});
