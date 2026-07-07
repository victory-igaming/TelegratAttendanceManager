import test from "node:test";
import assert from "node:assert/strict";
import { TelegramBot } from "node-telegram-bot-api";

test("TelegramBot named export is constructible in production-compatible imports", () => {
  assert.equal(typeof TelegramBot, "function");
  const bot = new TelegramBot("123456789:test-token", { polling: false });
  assert.ok(bot);
});
