import { need } from "./need.ts";
import type { Handlers, Services } from "./types.ts";

export const marketHandlers = (s: Services): Handlers<"market"> => {
  const market = () => need(s, "market", "使用市场雷达");
  return {
    "market.sources.list": () => market().sources(),
    "market.sources.get": (i) => market().source(i.id),
    "market.sources.paste": (i) => market().paste(i),
    "market.sources.fetch": (i) => market().fetchUrl(i),
    "market.sources.hide": (i) => market().hide(i.id),
    "market.charts.list": () => market().charts(),
    "market.charts.refresh": (i) => market().refreshChart(i.id, i.variant),
    "market.analyze": (i) => market().analyze(i),
    "market.reports.list": () => market().reports(),
    "market.reports.get": (i) => market().report(i.id),
    "market.apply": (i) => market().apply(i),
  };
};
