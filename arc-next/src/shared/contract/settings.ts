import { Settings } from "../domain.ts";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const settingsMethods = {
  "settings.get": method("read", empty, Settings, { refreshOn: ["settings"] }),
  "settings.set": method("critical", Settings, Settings),
} as const;
