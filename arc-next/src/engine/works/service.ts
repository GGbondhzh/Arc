import { BACKENDS, type ApiProvider, type Settings, type StageChoice } from "../../shared/domain.ts";
import type { Input, Output, WorkProfile } from "../../shared/ipc.ts";
import { cardChanges } from "../domain/cards.ts";
import { ArcError } from "../errors.ts";
import { missingKey } from "../models/api.ts";
import { withSpend } from "../models/spend.ts";
import { submitJson } from "../models/submit.ts";
import type { Backend } from "../models/types.ts";
import type { Queries } from "../queries.ts";
import type { SkillPack } from "../skills/packs.ts";
import { sha256, type Store } from "../store.ts";
import { ModelWork, SAMPLE_BUDGET, WORK_ROLE, workChecks, workPrompt } from "./extract.ts";
import { chapterTitles, measureWork, sampleWork } from "./sample.ts";
import type { WorkStore } from "./store.ts";

export interface WorkOptions {
  works: WorkStore; store: Store; reads: Queries; skill: () => SkillPack;
  backend: (choice: StageChoice, settings: Settings) => Backend; hasKey: (provider: ApiProvider) => boolean;
}

export class WorkService {
  private readonly o: WorkOptions;
  private running = false;
  constructor(options: WorkOptions) { this.o = options; }

  list() { return this.o.works.list(); }
  get(id: string) { return this.o.works.get(id); }

  async extract(i: Input<"works.extract">): Promise<WorkProfile> {
    const settings = this.o.reads.settings(), choice = settings.market, { provider } = BACKENDS[choice.backend];
    if (provider && !this.o.hasKey(provider)) throw new ArcError("INVALID", missingKey([provider]), { missingKeys: [provider] });
    if (this.running) throw new ArcError("CONFLICT", "已经有一次提炼在进行，请等它结束");
    this.running = true;
    try {
      const text = i.text.replace(/\r\n?/g, "\n").trim(), { sample } = sampleWork(text, SAMPLE_BUDGET);
      const stats = { ...measureWork(text), sampledChars: sample.replace(/\s/g, "").length };
      const { call, spend } = withSpend(this.o.backend(choice, settings));
      let checks: ReturnType<typeof workChecks> = [];
      const { value } = await submitJson(call, {
        purpose: "works", system: `${WORK_ROLE}\n\n${this.o.skill().text}`, maxOutputTokens: 5000,
        prompt: workPrompt({ title: i.title.trim(), stats, titles: chapterTitles(text), sample }),
      }, {
        schema: ModelWork, mode: "schema",
        check: (v, attempt) => { checks = workChecks(v, sample); return attempt === 1 ? checks.map((c) => c.message) : []; },
      });
      return this.o.works.add({
        title: i.title.trim(), textHash: sha256(text), stats, cards: { style: value.style, structure: value.structure, world: value.world },
        evidence: value.evidence, gaps: value.gaps, checks, backend: choice.backend, tokens: spend.tokens, costMicro: spend.costMicro,
      });
    } finally { this.running = false; }
  }

  apply(i: Input<"works.apply">): Output<"works.apply"> {
    const { store, works } = this.o, profile = works.get(i.id);
    const changes = cardChanges(store.entityMap(i.bookId), i.cards);
    if (!changes.length) throw new ArcError("INVALID", "卡片和这本书现在的一样，没有要更新的");
    return store.createProposal(i.bookId, { title: `按《${profile.title}》更新文风、结构和世界观卡片`, changes, chapter: null }, "author", (proposalId) => works.link(profile.id, proposalId, i.bookId));
  }
}
