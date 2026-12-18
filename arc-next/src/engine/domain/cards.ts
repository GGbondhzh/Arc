import { CARD_IDS, CARD_TITLES, type BookCards, type Body, type Change } from "../../shared/domain.ts";

export function cardChanges(entities: { current: ReadonlyMap<string, { body: unknown }>; versions: ReadonlyMap<string, number> }, cards: BookCards): Change[] {
  return (Object.keys(CARD_TITLES) as Array<keyof BookCards>).flatMap((k) => {
    const text = cards[k]?.trim(), id = CARD_IDS[k], key = `setting/${id}`;
    if (!text || (entities.current.get(key)?.body as Body<"setting"> | undefined)?.body === text) return [];
    return [{ kind: "setting", id, expectVersion: entities.versions.get(key) ?? 0, body: { title: CARD_TITLES[k], body: text, keywords: [] } }];
  });
}
