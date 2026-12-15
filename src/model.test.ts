import { it, expect } from "vitest";
import { lane, badge, elapsed, matches, type Session } from "./model";
const card = {
  status: "attention",
  attention_reason: "error",
  project_path: "/dev/app",
  title: "Test",
  branch: "feat/new",
  issue_number: 42,
} as Session;
it("maps pause to the running lane", () => expect(lane("paused")).toBe("running"));
it("distinguishes attention reasons", () => {
  expect(badge(card)).toBe("エラー停止");
  expect(badge({ ...card, attention_reason: "waiting" })).toBe("返答待ち");
});
it("combines project, state and text filters", () => {
  expect(matches(card, "/dev/app", "attention", " NEW ")).toBe(true);
  expect(matches(card, "", "running", "")).toBe(false);
  expect(matches(card, "/other/app", "", "test")).toBe(false);
  expect(matches(card, "", "", "42")).toBe(true);
});
it("formats elapsed time", () => {
  expect(elapsed(60, 3720)).toBe("1時間 1分");
  expect(elapsed(60, 0)).toBe("0分");
});
