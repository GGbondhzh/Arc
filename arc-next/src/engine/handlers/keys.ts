import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const keysHandlers = (s: Services): Handlers<"keys"> => ({
  "keys.test": (i) => need(s, "keys", "测试 API 连接").test(i.provider),
});
