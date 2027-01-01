import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { normalizeEvolutionWebhook } from "../src/modules/channels/whatsapp/evolution.webhook";
import { findHiddenChatId, setChatLabel, setWebhook } from "../src/modules/channels/whatsapp/evolution-http";
import { MAX_ATTEMPTS, isOwnLabel, linkChanges, openOrgs, stageLabelsOpen, syncChat, syncNumber, type DueChat, type LabelEngine } from "../src/modules/channels/whatsapp/stage-labels";

const ENTRY = "2027-01-02T10:00:00.123456+00:00";
const chat = (over: Partial<DueChat> = {}): DueChat => ({
  session_id: "s1", organization_id: "o1", channel_account_id: "a1", peer: "900000000001@s.whatsapp.net", chat_jid: null,
  entry: ENTRY, target: "7", placed: [], attempts: 0, ...over,
});
function engine(opts: { lid?: string | null; failOn?: (labelId: string, on: boolean) => boolean } = {}) {
  const log: string[] = [];
  const e: LabelEngine = {
    hiddenId: async () => { log.push("lookup"); return opts.lid === undefined ? "111@lid" : opts.lid; },
    set: async (jid, id, on) => { if (opts.failOn?.(id, on)) throw new Error("engine down"); log.push(`${on ? "+" : "-"}${id} ${jid}`); },
    pause: async () => void log.push("pause"),
  };
  return { e, log };
}

describe("one chat", () => {
  test("the new label goes on first, then the one we had put comes off", async () => {
    const { e, log } = engine();
    const { row, failed } = await syncChat(chat({ placed: ["5"] }), e);
    expect(log).toEqual(["lookup", "+7 111@lid", "pause", "-5 111@lid"]);
    expect(failed).toBe(false);
    expect(row).toMatchObject({ placed: ["7"], handled_entry: ENTRY, chat_jid: "111@lid", attempts: 0, last_error: null, next_try_at: null });
  });
  test("a stage without a label only takes ours off", async () => {
    const { e, log } = engine();
    expect((await syncChat(chat({ target: null, placed: ["5"] }), e)).row.placed).toEqual([]);
    expect(log).toEqual(["lookup", "-5 111@lid"]);
  });
  test("the hidden id is asked for once, and not at all when the chat is under it", async () => {
    for (const over of [{ chat_jid: "222@lid" }, { peer: "222@lid" }]) {
      const { e, log } = engine();
      await syncChat(chat(over), e);
      expect(log).toEqual(["+7 222@lid"]);
    }
  });
  test("without a hidden id nothing is changed and it is tried again later", async () => {
    const { e, log } = engine({ lid: null });
    const now = new Date("2027-01-02T10:01:00Z");
    const { row, failed } = await syncChat(chat(), e, () => now);
    expect(log).toEqual(["lookup"]);
    expect(failed).toBe(true);
    expect(row.handled_entry).toBeUndefined();
    expect(row).toMatchObject({ placed: [], attempts: 1, tried_entry: ENTRY, next_try_at: "2027-01-02T10:03:00.000Z" });
    expect(row.last_error).toBeTruthy();
  });
  test("when only taking the old one off fails, both are remembered and the retry does just that", async () => {
    const first = await syncChat(chat({ placed: ["5"] }), engine({ failOn: (_id, on) => !on }).e);
    expect(first.row.placed).toEqual(["5", "7"]);
    const { e, log } = engine();
    const second = await syncChat(chat({ placed: first.row.placed, chat_jid: first.row.chat_jid, attempts: 1 }), e);
    expect(log).toEqual(["-5 111@lid"]);
    expect(second.row.placed).toEqual(["7"]);
  });
  test("after the last try this move is left alone, with the reason kept", async () => {
    const { row } = await syncChat(chat({ attempts: MAX_ATTEMPTS - 1 }), engine({ failOn: () => true }).e);
    expect(row).toMatchObject({ handled_entry: ENTRY, last_error: "engine down", next_try_at: null, placed: [] });
  });
});

describe("one number", () => {
  test("pauses between chats and saves each one", async () => {
    const { e, log } = engine();
    const saved: string[] = [];
    const r = await syncNumber([chat({ chat_jid: "1@lid" }), chat({ session_id: "s2", chat_jid: "2@lid" })], e, async (row) => void saved.push(row.session_id));
    expect(log).toEqual(["+7 1@lid", "pause", "+7 2@lid"]);
    expect(saved).toEqual(["s1", "s2"]);
    expect(r).toEqual({ done: 2, failed: 0 });
  });
  test("customers whose id is not known yet do not hold the others back", async () => {
    const saved: string[] = [];
    const chats = [chat(), chat({ session_id: "s2" }), chat({ session_id: "s3", chat_jid: "3@lid" })];
    expect(await syncNumber(chats, engine({ lid: null }).e, async (row) => void saved.push(row.session_id))).toEqual({ done: 1, failed: 2 });
    expect(saved).toEqual(["s1", "s2", "s3"]);
  });
  test("the wait between tries grows to an hour, not more", async () => {
    const now = new Date("2027-01-02T10:00:00Z");
    const wait = async (attempts: number) => Date.parse((await syncChat(chat({ attempts }), engine({ failOn: () => true }).e, () => now)).row.next_try_at!) - now.getTime();
    expect([await wait(0), await wait(4), await wait(5), await wait(20)].map((ms) => ms / 60_000)).toEqual([2, 32, 60, 60]);
  });
  test("two failures in a row stop the number until the next round", async () => {
    const saved: string[] = [];
    const chats = ["s1", "s2", "s3"].map((session_id) => chat({ session_id, chat_jid: "1@lid" }));
    expect(await syncNumber(chats, engine({ failOn: () => true }).e, async (row) => void saved.push(row.session_id))).toEqual({ done: 0, failed: 2 });
    expect(saved).toEqual(["s1", "s2"]);
  });
});

test("the feature is open only for the listed organizations", () => {
  expect(stageLabelsOpen(undefined, "a")).toBe(false);
  expect(stageLabelsOpen("", "a")).toBe(false);
  expect(stageLabelsOpen("b, a", "a")).toBe(true);
  expect(stageLabelsOpen("b", "a")).toBe(false);
  expect(stageLabelsOpen("*", "a")).toBe(true);
  expect(openOrgs("*")).toBeNull();
  expect(openOrgs(" ")).toEqual([]);
});

test("WhatsApp's own lists are never offered", () => {
  expect(["1", "2", "3", "4", "7", "12", "", "x"].filter(isOwnLabel)).toEqual(["4", "7", "12"]);
});

test("saving keeps the date of the links that did not change", () => {
  const before = [{ stageId: "a", labelId: "4" }, { stageId: "b", labelId: "7" }, { stageId: "c", labelId: "8" }];
  const after = [{ stageId: "a", labelId: "4" }, { stageId: "b", labelId: "9" }, { stageId: "d", labelId: "7" }];
  expect(linkChanges(before, after)).toEqual({ set: [{ stageId: "b", labelId: "9" }, { stageId: "d", labelId: "7" }], remove: ["c"] });
});

test("a label made, renamed or deleted on the phone is understood, with its Arabic name", () => {
  const event = (data: unknown) => normalizeEvolutionWebhook({ event: "labels.edit", instance: "w1", data });
  expect(event({ id: "7", name: "عرض سعر", color: 15, deleted: false })).toEqual({ accountRef: "w1", events: [{ kind: "label.saved", id: "7", name: "عرض سعر", deleted: false }] });
  expect(event({ id: "7", deleted: true }).events).toEqual([{ kind: "label.saved", id: "7", name: "", deleted: true }]);
  expect(event({}).events).toEqual([]);
});

describe("the engine's calls", () => {
  const realFetch = globalThis.fetch;
  const env = { url: process.env.EVOLUTION_API_URL, key: process.env.EVOLUTION_API_KEY };
  let sent: { url: string; body: any }[] = [];
  let answer: unknown = {};
  beforeEach(() => {
    sent = []; answer = {};
    process.env.EVOLUTION_API_URL = "http://engine.test"; process.env.EVOLUTION_API_KEY = "test";
    globalThis.fetch = (async (url: any, init: any) => { sent.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer)); }) as any;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const [name, value] of [["EVOLUTION_API_URL", env.url], ["EVOLUTION_API_KEY", env.key]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  test("put on and take off", async () => {
    await setChatLabel("w1", "111@lid", "7", true);
    await setChatLabel("w1", "111@lid", "7", false);
    expect(sent.map((s) => s.body)).toEqual([{ number: "111@lid", labelId: "7", action: "add" }, { number: "111@lid", labelId: "7", action: "remove" }]);
  });
  test("the hidden id is taken only from a message of this very customer", async () => {
    const key = (remoteJid: string, remoteJidAlt: string) => ({ messages: { records: [{ key: { remoteJid, remoteJidAlt } }] } });
    answer = key("111@lid", "900000000001@s.whatsapp.net");
    expect(await findHiddenChatId("w1", "900000000001@s.whatsapp.net")).toBe("111@lid");
    expect(await findHiddenChatId("w1", "900000000001")).toBe("111@lid");
    expect(await findHiddenChatId("w1", "900000000002")).toBeNull();
    answer = { messages: { records: [] } };
    expect(await findHiddenChatId("w1", "900000000001")).toBeNull();
  });
  test("label events are asked for only where wanted", async () => {
    await setWebhook("w1", "http://site.test");
    await setWebhook("w1", "http://site.test", ["LABELS_EDIT"]);
    expect(sent.map((s) => s.body.webhook.events.includes("LABELS_EDIT"))).toEqual([false, true]);
  });
});
