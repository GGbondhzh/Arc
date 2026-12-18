import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const worksHandlers = (s: Services): Handlers<"works"> => {
  const works = () => need(s, "works", "从作品提炼卡片");
  return {
    "works.list": () => works().list(),
    "works.get": (i) => works().get(i.id),
    "works.extract": (i) => works().extract(i),
    "works.apply": (i) => works().apply(i),
  };
};
