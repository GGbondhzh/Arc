import { ChapterIcon, PlusIcon, PreferenceIcon, ProposalIcon, QuillIcon, RadarIcon, TruthIcon } from "../components/ArcIcons.tsx";

export interface PageDef {
  id: string;
  label: string;
  icon: typeof ProposalIcon;
  needsBook: boolean;
  inNav: boolean;
}

export const PAGES = [
  { id: "proposals", label: "写作", icon: ProposalIcon, needsBook: true, inNav: true },
  { id: "chapters", label: "章节", icon: ChapterIcon, needsBook: true, inNav: true },
  { id: "truth", label: "故事设定", icon: TruthIcon, needsBook: true, inNav: true },
  { id: "market", label: "市场雷达", icon: RadarIcon, needsBook: false, inNav: true },
  { id: "works", label: "作品提炼", icon: QuillIcon, needsBook: false, inNav: true },
  { id: "new-book", label: "新建作品", icon: PlusIcon, needsBook: false, inNav: false },
  { id: "settings", label: "设置", icon: PreferenceIcon, needsBook: false, inNav: true },
] as const satisfies readonly PageDef[];

export type PageId = (typeof PAGES)[number]["id"];
export const DEFAULT_PAGE: PageId = "proposals";
export const isPageId = (value: unknown): value is PageId => PAGES.some((p) => p.id === value);
