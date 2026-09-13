import { describe, expect, it } from "vitest";
import { createQueue, QUEUE_LIMIT, type ActivityEvent } from "./queue";

const ev = (i: number): ActivityEvent => ({ kind: "click", name: `b${i}`, path: "/fleet", device: "desktop" });

describe("очередь событий", () => {
  it("копит и отдаёт всё разом, после drain пустая", () => {
    const q = createQueue<ActivityEvent>();
    q.push(ev(1));
    q.push(ev(2));
    expect(q.size).toBe(2);
    expect(q.drain().map((e) => e.name)).toEqual(["b1", "b2"]);
    expect(q.size).toBe(0);
    expect(q.drain()).toEqual([]);
  });
  it("больше лимита не держит — лишнее отбрасывается молча", () => {
    const q = createQueue<ActivityEvent>();
    for (let i = 0; i < QUEUE_LIMIT + 20; i++) q.push(ev(i));
    expect(q.size).toBe(QUEUE_LIMIT);
    expect(q.drain()).toHaveLength(QUEUE_LIMIT);
    q.push(ev(99));
    expect(q.size).toBe(1);
  });
});
