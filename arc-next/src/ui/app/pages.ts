import { ChapterIcon, EvalIcon, JudgeIcon, PlusIcon, PreferenceIcon, ProposalIcon, TraceIcon, TruthIcon } from "../components/ArcIcons.tsx";

export type Audience = "writer" | "developer";

export interface PageDef {
  id: string;
  label: string;
  icon: typeof ProposalIcon;
  audience: Audience;
  needsBook: boolean;
}

export const PAGES = [
  { id: "proposals", label: "工作台", icon: ProposalIcon, audience: "writer", needsBook: true },
  { id: "new-book", label: "新建书", icon: PlusIcon, audience: "writer", needsBook: false },
  { id: "chapters", label: "章节", icon: ChapterIcon, audience: "writer", needsBook: true },
  { id: "truth", label: "真相", icon: TruthIcon, audience: "writer", needsBook: true },
  { id: "trace", label: "Trace", icon: TraceIcon, audience: "developer", needsBook: true },
  { id: "eval", label: "评测", icon: EvalIcon, audience: "developer", needsBook: false },
  { id: "judge", label: "Judge", icon: JudgeIcon, audience: "developer", needsBook: false },
  { id: "settings", label: "设置", icon: PreferenceIcon, audience: "writer", needsBook: false },
] as const satisfies readonly PageDef[];

export type PageId = (typeof PAGES)[number]["id"];
export const DEFAULT_PAGE: PageId = "proposals";
export const isPageId = (value: unknown): value is PageId => PAGES.some((p) => p.id === value);
